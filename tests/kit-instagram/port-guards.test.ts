/**
 * 인스타 자동화 키트 v1.11 이식 — 바꿔 끼운 부분 시험(배정서 MASTER-KITS-AS-IS-PORT 2항, Claude-IT12master msg_26278fb4a01d).
 * 1. 비밀값 봉투(토큰·NewsBlur 비밀번호 암호화) 2. 게시 스위치(global + instagram, 기본 닫힘) 3. 키 이름 짝
 * 4. 사이트 관리자 확인 5. 소스 지킴(평문 키 표·토큰 표 직접 접근·키트 원래 루트 주소·AIMaster 판정 없음)
 */
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const rpc = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("@/server/distribution/blog/service", () => ({ getServiceRpcClient: () => (rpc.fn ? { rpc: rpc.fn } : null) }));
const actor = vi.hoisted(() => ({ value: { ok: true, actorId: "u1" } as { ok: true; actorId: string } | { ok: false; reason: string } }));
vi.mock("@/server/distribution/actor", () => ({ requireDistributionActor: async () => actor.value }));
const nav = vi.hoisted(() => ({ notFound: vi.fn(() => { throw new Error("NOT_FOUND"); }), redirect: vi.fn((to: string) => { throw new Error("REDIRECT " + to); }) }));
vi.mock("next/navigation", () => nav);
const user = vi.hoisted(() => ({ value: { id: "u1", email: "a@example.com" } as { id: string; email: string } | null }));
vi.mock("@/server/kit-instagram/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: user.value } }) } }) }));

const { parseKeyring } = await import("@/server/distribution/connections/crypto");
const { sealKitSecret, openKitSecret, isSealed, SEALED_PREFIX } = await import("@/server/kit-instagram/lib/secretBox");
const { isInstagramPublishOpen, INSTAGRAM_PUBLISH_OFF_MESSAGE } = await import("@/server/kit-instagram/lib/instagram/publishSwitch");
const { publishInstagramPost, publishInstagramCarousel } = await import("@/server/kit-instagram/lib/instagram/publish");
const { KIT_TO_SITE_KEY } = await import("@/server/kit-instagram/lib/operatorKeys");
const { API_KEY_PROVIDERS } = await import("@/server/distribution/api-keys/core");
const { evaluateProgramAccess } = await import("@/server/kit-instagram/lib/cardnews/programAccess");
const access = await import("@/server/kit-instagram/lib/access");

const kr = parseKeyring(`v1:${randomBytes(32).toString("base64")}`);
if (kr.status !== "ok") throw new Error("시험 키링 실패");
const keyring = kr.keyring;
const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const row = (scope: string, on: boolean) => ({ scope, live_enabled: on, version: 1, reason: "점검", updated_by: null, updated_at: "2026-12-04T00:00:00Z" });

describe("1. 비밀값 봉투", () => {
  it("왕복: 짧은 비밀번호·공백·한글도 그대로 돌아온다", () => {
    for (const plain of ["a", "pass word", "비밀번호123", "IGQVJ" + "x".repeat(200)]) {
      const sealed = sealKitSecret(U1, "newsblur_password", plain, keyring);
      expect(sealed && isSealed(sealed)).toBe(true);
      if (plain.length > 8) expect(sealed).not.toContain(plain);
      expect(openKitSecret(U1, "newsblur_password", sealed, keyring)).toBe(plain);
    }
  });
  it("다른 회원·다른 용도·옛 평문·깨진 값·키 없음은 풀리지 않는다(null)", () => {
    const sealed = sealKitSecret(U1, "instagram_access_token", "token-value-123", keyring)!;
    expect(openKitSecret(U2, "instagram_access_token", sealed, keyring)).toBeNull();
    expect(openKitSecret(U1, "platform_access_token", sealed, keyring)).toBeNull();
    expect(openKitSecret(U1, "instagram_access_token", "token-value-123", keyring)).toBeNull();
    expect(openKitSecret(U1, "instagram_access_token", SEALED_PREFIX + "not-base64-json", keyring)).toBeNull();
    expect(openKitSecret(U1, "instagram_access_token", sealed, null)).toBeNull();
  });
  it("키가 없거나 값이 비었거나 너무 길면 봉투를 만들지 않는다", () => {
    expect(sealKitSecret(U1, "newsblur_password", "x", null)).toBeNull();
    expect(sealKitSecret(U1, "newsblur_password", "", keyring)).toBeNull();
    expect(sealKitSecret("", "newsblur_password", "x", keyring)).toBeNull();
    expect(sealKitSecret(U1, "pending_connection", "가".repeat(1001), keyring)).toBeNull(); // 3,003바이트
    expect(sealKitSecret(U1, "pending_connection", "a".repeat(3000), keyring)).not.toBeNull();
  });
});

describe("2. 게시 스위치(global + instagram)", () => {
  beforeEach(() => rpc.fn.mockReset());
  it("둘 다 켜졌을 때만 열림, DB 함수에 회원 id를 넘긴다", async () => {
    rpc.fn.mockResolvedValue({ data: [row("global", true), row("instagram", true), row("threads", false)], error: null });
    expect(await isInstagramPublishOpen("u1")).toBe(true);
    expect(rpc.fn).toHaveBeenCalledWith("distribution_get_live_controls", { p_actor_id: "u1" });
  });
  it.each([
    ["global 꺼짐", { data: [row("global", false), row("instagram", true)], error: null }],
    ["instagram 꺼짐", { data: [row("global", true), row("instagram", false)], error: null }],
    ["instagram 행 없음", { data: [row("global", true)], error: null }],
    ["읽기 오류", { data: null, error: { message: "denied" } }],
    ["모양 틀림", { data: [{ scope: "global" }], error: null }],
    ["배열 아님", { data: { global: true }, error: null }],
  ])("%s → 닫힘", async (_n, res) => {
    rpc.fn.mockResolvedValue(res);
    expect(await isInstagramPublishOpen("u1")).toBe(false);
  });
  it("회원 id가 비었거나 RPC가 던지면 닫힘", async () => {
    expect(await isInstagramPublishOpen("")).toBe(false);
    // vi.fn이 던진 오류는 vitest가 함수 결과(false)와 따로 실패로 세므로, 이 경우만 보통 함수로 잠시 바꿔 catch 경로를 확인한다.
    const saved = rpc.fn;
    rpc.fn = (async () => {
      throw new Error("network");
    }) as unknown as typeof saved;
    try {
      expect(await isInstagramPublishOpen("u1")).toBe(false);
    } finally {
      rpc.fn = saved;
    }
  });
  it("닫혀 있으면 피드·캐러셀 모두 Graph API를 부르기 전에 멈춘다", async () => {
    rpc.fn.mockResolvedValue({ data: [row("global", false), row("instagram", true)], error: null });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const base = { actorId: "u1", graphBase: "https://graph.example", accessToken: "t".repeat(20), igUserId: "1", caption: "c" };
    await expect(publishInstagramPost({ ...base, imageUrl: "https://img.example/a.jpg" })).rejects.toThrow(INSTAGRAM_PUBLISH_OFF_MESSAGE);
    await expect(publishInstagramCarousel({ ...base, imageUrls: ["https://img.example/a.jpg", "https://img.example/b.jpg"] })).rejects.toThrow(INSTAGRAM_PUBLISH_OFF_MESSAGE);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("3. 키 이름 짝", () => {
  it("키트 키 11개(통합 로그인 구성 ID 포함)가 모두 사이트 키 저장소 이름으로 이어진다", () => {
    expect(Object.keys(KIT_TO_SITE_KEY)).toHaveLength(11);
    for (const site of Object.values(KIT_TO_SITE_KEY)) expect(API_KEY_PROVIDERS).toContain(site);
    // Instagram 앱(meta_app_*) → instagram_app_* 대체는 2026-12-06 삭제(Instagram 로그인 방식 연동 삭제)
    expect(Object.keys(KIT_TO_SITE_KEY)).not.toContain("meta_app_id");
    expect(Object.keys(KIT_TO_SITE_KEY)).not.toContain("meta_app_secret");
    expect(API_KEY_PROVIDERS as readonly string[]).not.toContain("instagram_app_id");
    expect(API_KEY_PROVIDERS as readonly string[]).not.toContain("instagram_app_secret");
    expect(KIT_TO_SITE_KEY.facebook_app_id).toBe("facebook_app_id");
    expect(KIT_TO_SITE_KEY.facebook_app_secret).toBe("facebook_app_secret");
    expect(KIT_TO_SITE_KEY.unified_config_id).toBe("instagram_unified_config_id");
  });
});

describe("3-1. 사이트 예약 호출 기본 꺼짐(Backend msg_56a1d7016d46)", () => {
  const mods = [
    ["@/server/kit-instagram/lib/posts/memberScheduler", "INSTA_PLATFORM_SCHEDULER"],
    ["@/server/kit-instagram/lib/cardnews/instagram/memberScheduler", "CNS_PLATFORM_SCHEDULER"],
  ] as const;
  it.each(mods)("%s: 환경 값이 on일 때만 켜짐·vercel 기본, 그 밖에는 꺼짐·cron-job.org 기본", async (mod, env) => {
    for (const [value, on] of [[undefined, false], ["", false], ["off", false], ["true", false], ["1", false], ["on", true], [" ON ", true]] as const) {
      vi.resetModules();
      if (value === undefined) vi.stubEnv(env, undefined as unknown as string);
      else vi.stubEnv(env, value);
      const m = (await import(mod)) as { platformSchedulerEnabled: () => boolean; DEFAULT_SCHEDULER_MODE: string };
      expect(m.platformSchedulerEnabled(), `${env}=${String(value)}`).toBe(on);
      expect(m.DEFAULT_SCHEDULER_MODE, `${env}=${String(value)}`).toBe(on ? "vercel" : "cronjob");
    }
    vi.unstubAllEnvs();
  });
});

describe("4. 사이트 관리자 확인", () => {
  beforeEach(() => {
    actor.value = { ok: true, actorId: "u1" };
    user.value = { id: "u1", email: "a@example.com" };
  });
  it("판정: 관리자 역할 + 승인 프로필만 허용, 정지는 따로", () => {
    expect(evaluateProgramAccess({ isAdminRole: true, approvalStatus: "approved" }).allowed).toBe(true);
    expect(evaluateProgramAccess({ isAdminRole: true, approvalStatus: "pending" }).allowed).toBe(false);
    expect(evaluateProgramAccess({ isAdminRole: false, approvalStatus: "approved" }).allowed).toBe(false);
    expect(evaluateProgramAccess({ isAdminRole: true, approvalStatus: "suspended" }).reason).toBe("suspended");
  });
  it("화면: 관리자면 통과, 관리자가 아니면 404, 로그인이 없으면 /login", async () => {
    await expect(access.requireProgramAccess()).resolves.toMatchObject({ id: "u1" });
    actor.value = { ok: false, reason: "not_admin" };
    await expect(access.requireProgramAccess()).rejects.toThrow("NOT_FOUND");
    user.value = null;
    await expect(access.requireProgramAccess()).rejects.toThrow("REDIRECT /login");
  });
  it("API: 401·403·통과, 다른 회원으로 판정되면 거부", async () => {
    expect(await access.checkProgramAccessApi()).toMatchObject({ allowed: true });
    actor.value = { ok: true, actorId: "someone-else" };
    expect(await access.checkProgramAccessApi()).toMatchObject({ allowed: false, status: 403 });
    actor.value = { ok: false, reason: "not_admin" };
    expect(await access.checkProgramAccessApi()).toMatchObject({ allowed: false, status: 403 });
    user.value = null;
    expect(await access.checkProgramAccessApi()).toMatchObject({ allowed: false, status: 401 });
  });
});

describe("5. 소스 지킴", () => {
  const root = process.cwd();
  const dirs = ["src/server/kit-instagram", "src/components/kit-instagram", "src/app/admin/automation/instagram", "src/app/api/automation/instagram"];
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const files = dirs.flatMap((d) => walk(join(root, d))).filter((p) => /\.(ts|tsx)$/.test(p));
  // 파일마다 한 번만 읽어 기억한다(예전엔 시험마다·한 시험 안에서도 여러 번 다시 읽어 부하 때 20초도 넘김, Tester msg_b8adef9d2c5f 2026-12-06). 검사 내용은 그대로.
  const codeCache = new Map<string, string>();
  const code = (p: string): string => {
    let c = codeCache.get(p);
    if (c === undefined) {
      c = readFileSync(p, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
      codeCache.set(p, c);
    }
    return c;
  };
  const rel = (p: string) => relative(root, p).split(sep).join("/");

  // 소스 전체를 훑는 시험이라 시험 여러 개를 함께 돌리는 부하에서 기본 5초를 넘길 수 있음(단독 약 1초). 검사 내용은 그대로, 이 시험만 제한 시간 20초(2026-12-05, 지휘자 요청 msg_cf461bafa2c2).
  it("평문 키 표(user_api_keys)·AIMaster 표(programs·notices·usage_logs)를 읽지 않는다", () => {
    for (const f of files) expect(code(f), rel(f)).not.toMatch(/\.from\("(user_api_keys|programs|notices|usage_logs|subscriptions|user_program_access)"\)/);
  }, 20_000);
  // 소스 전체를 훑는 시험이라 시험 여러 개를 함께 돌리는 부하에서 기본 5초를 넘겨 가끔 실패(단독 약 1초). 검사 내용은 그대로, 이 시험만 제한 시간 20초(2026-12-05, 지휘자 배정 msg_3886e9330f15).
  it("토큰·비밀번호 표는 저장 함수에서만 다룬다", () => {
    const allowed: Record<string, string> = {
      insta_accounts: "src/server/kit-instagram/lib/instagram/accountStore.ts",
      insta_newsblur_accounts: "src/server/kit-instagram/lib/newsblurStore.ts",
    };
    for (const f of files) for (const [t, only] of Object.entries(allowed)) if (code(f).includes(`.from("${t}")`)) expect(rel(f), t).toBe(only);
    for (const f of files.filter((p) => code(p).includes('.from("insta_member_platform_accounts")'))) {
      expect(["src/server/kit-instagram/lib/memberIntegrations.ts", "src/server/kit-instagram/lib/instagram/memberAccount.ts"]).toContain(rel(f));
    }
  }, 20_000);
  it("저장 함수는 봉투를 씌워 저장한다", () => {
    const store = readFileSync(join(root, "src/server/kit-instagram/lib/instagram/accountStore.ts"), "utf8");
    expect(store).toContain("access_token: sealed");
    expect(readFileSync(join(root, "src/server/kit-instagram/lib/newsblurStore.ts"), "utf8")).toContain("password: sealed");
    const mi = readFileSync(join(root, "src/server/kit-instagram/lib/memberIntegrations.ts"), "utf8");
    expect(mi).toContain("access_token: sealedAccess");
    expect(mi).not.toMatch(/access_token: (input|token)\.accessToken/);
    expect(readFileSync(join(root, "src/app/api/automation/instagram/instagram/callback/route.ts"), "utf8")).not.toContain("JSON.stringify(pending), {");
  });
  // 소스 전체를 훑는 시험이라 시험 여러 개를 함께 돌리는 부하에서 기본 5초를 넘길 수 있음(단독 약 1초). 검사 내용은 그대로, 이 시험만 제한 시간 20초(2026-12-05, 지휘자 요청 msg_cf461bafa2c2).
  it("키트 원래 루트 주소(/settings·/dashboard·/api/cardnews…)가 남지 않는다", () => {
    const re = /["'`]\/(accounts|candidates|cardnews|dashboard|guide|posts|settings)(?=[/?#"'`$\s])|["'`]\/api\/(cardnews|instagram|posts|projects|settings|templates|work-inbox)(?=[/?"'`])/;
    for (const f of files) expect(code(f), rel(f)).not.toMatch(re);
  }, 20_000);
  // 화면의 BUYLIFE 공개 매뉴얼 링크(GuideLinkButton 등, 새 창 안내)는 외부 안내라 두고, 서버·API의 실행 주소만 막는다.
  // 소스 전체를 훑는 시험이라 시험 여러 개를 함께 돌리는 부하에서 기본 5초를 넘길 수 있음(단독 약 1초). 검사 내용은 그대로, 이 시험만 제한 시간 20초(2026-12-05, 지휘자 요청 msg_cf461bafa2c2).
  it("AIMaster 판정(휴대폰·is_admin·retention_exempt)이 없고, 서버·API에 buylife.xyz 실행 주소가 없다", () => {
    for (const f of files) {
      const c = code(f);
      expect(c, rel(f)).not.toMatch(/is_admin|retention_exempt|\.phone\b/);
      const server = /^src\/(server|app\/api)\//.test(rel(f)) && !rel(f).endsWith("lib/nukkiHandoff.ts");
      if (server) expect(c, rel(f)).not.toMatch(/https:\/\/[a-z-]*\.?buylife\.xyz|NEXT_PUBLIC_MAIN_SITE_URL/);
    }
  }, 20_000);
  it("설정 화면 키 칸은 입력 없이 연결 관리로만 안내하고, 옆 메뉴는 사이트 로그아웃·관리 홈을 쓴다", async () => {
    const row = readFileSync(join(root, "src/components/kit-instagram/settings/ApiKeyRow.tsx"), "utf8");
    expect(row).not.toMatch(/name="apiKey"|saveApiKeyAction|deleteApiKeyAction|type="password"/);
    expect(row).toContain("href={KEY_SETTINGS_HREF}");
    // 링크 끝 칸 표시(#cn-keys)가 연결 관리 화면의 API 키 칸에 실제로 있다(Backend msg_e0338ab71e60: #cn-ai는 AI 모델 칸)
    const { KEY_SETTINGS_HREF } = await import("@/server/kit-instagram/lib/operatorKeys");
    const [hrefPath, anchor] = KEY_SETTINGS_HREF.split("#");
    expect(hrefPath).toBe("/admin/distribution/connections");
    expect(anchor).toBe("cn-keys");
    expect(readFileSync(join(root, "src/app/admin/distribution/connections/page.tsx"), "utf8")).toContain(`id="${anchor}"`);
    const side = readFileSync(join(root, "src/components/kit-instagram/layout/Sidebar.tsx"), "utf8");
    expect(side.split('<form action="/auth/signout" method="post">').length - 1).toBe(2);
    expect(side).not.toContain("signOutAction");
    expect(side).not.toContain("buylife.xyz/programs");
    expect(side).toContain('href="/admin"');
  });
  it("운영 SQL: migration엔 storage 문장이 없고, APPLY는 migration 전체 + 버킷 2개·정책 4개, ROLLBACK은 표 14개를 지운다", () => {
    const mig = readFileSync(join(root, "supabase/migrations/20261204150000_kit_instagram_tables.sql"), "utf8");
    const sqlOnly = mig.split("\n").filter((l) => !/^\s*--/.test(l)).join("\n");
    expect(sqlOnly).not.toMatch(/storage\./);
    const ops = (n: string) => readFileSync(join(root, "supabase/operations/insta-v111", n), "utf8");
    const apply = ops("APPLY.sql");
    // 한 트랜잭션: begin → 시작 검사 → migration 본문 바이트 그대로 → 운영 전용 → 사후 검사 → commit → 완료 표시
    const marker = "-- ===== 20261204150000_kit_instagram_tables.sql 본문(바이트 그대로) =====\n";
    const at = apply.indexOf(marker + mig);
    expect(at).toBeGreaterThan(0);
    expect(apply.split(mig)).toHaveLength(2);
    const before = apply.slice(0, at);
    expect(before).toMatch(/^begin;$/m);
    expect(before).toContain("raise exception 'precheck: already applied");
    const tail = apply.slice(at + marker.length + mig.length);
    expect(tail).toContain("raise exception 'postcheck:");
    expect(tail.trimEnd().endsWith("commit;\nselect 'kit_instagram_applied' as result;")).toBe(true);
    expect(tail).toContain("'cardnews-images', 'cardnews-images', true");
    expect(tail).toContain("'insta-post-images', 'insta-post-images', true");
    expect(tail.match(/create policy insta_post_images_\w+ on storage\.objects/g)).toHaveLength(4);
    expect(tail.match(/to authenticated[\s\S]*?private\.is_distribution_admin\(\)/g)).toHaveLength(3);
    const tables = [...mig.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1]);
    expect(tables).toHaveLength(14);
    const rb = ops("ROLLBACK.sql");
    for (const t of tables) expect(rb, t).toContain(`drop table if exists public.${t};`);
    expect(ops("PRECHECK.sql")).not.toMatch(/\b(insert|update|delete|drop|create|alter|grant)\b/i);
  });
  it("NOTICE를 보존한다", () => {
    expect(readFileSync(join(root, "src/server/kit-instagram/NOTICE"), "utf8")).toContain("BUYLIFE");
  });
});
