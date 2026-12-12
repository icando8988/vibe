/**
 * 계정별 API 키·채널 연결 통합 저장(20261212130000_member_channel_accounts.sql) 시험.
 * 봉투는 모양만 맞춘 가짜 값(실제 키 없음). 같은 계정 안에서만 보이고, 표 직접 접근·다른 계정 접근은 막혀야 한다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;
const ADM = "00000000-0000-4000-8000-0000000000b1";
const ADM2 = "00000000-0000-4000-8000-0000000000b2";
const PADM = "00000000-0000-4000-8000-0000000000b3";
const MEM = "00000000-0000-4000-8000-0000000000b4";
const CT = "Y2lwaGVydGV4dA==";
const NONCE = "AAAAAAAAAAAAAAAA";
const TAG = "AAAAAAAAAAAAAAAAAAAAAA==";
type J = Record<string, unknown>;

async function svc(fn: string, params: unknown[]): Promise<unknown> {
  const ph = params.map((_, i) => `$${i + 1}`).join(", ");
  await db.exec("begin");
  try {
    await db.exec("set local role service_role");
    const r = await db.query(`select public.${fn}(${ph}) r`, params);
    await db.exec("commit");
    return (r.rows[0] as J).r;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const svcErr = async (fn: string, params: unknown[]) => {
  try {
    await svc(fn, params);
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "error";
  }
};
const rows = async (sql: string, params: unknown[] = []) => (await run(db, null, null, sql, params)).rows as J[];
const saveAcc = (actor: string, channel: string, ext: string, settings: J = {}, secret = true, label: string | null = null) =>
  svc("member_channel_account_save", [actor, channel, ext, label, JSON.stringify(settings), [], null, null, "test",
    secret ? 1 : null, secret ? 1 : null, secret ? CT : null, secret ? NONCE : null, secret ? TAG : null]) as Promise<J>;

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id) values ('${ADM}'), ('${ADM2}'), ('${PADM}'), ('${MEM}');
     insert into public.profiles (id, display_name, approval_status) values
       ('${ADM}', 'adm', 'approved'), ('${ADM2}', 'adm2', 'approved'), ('${PADM}', 'padm', 'pending'), ('${MEM}', 'mem', 'approved')
       on conflict (id) do update set approval_status = excluded.approval_status;
     insert into public.role_assignments (user_id, role, granted_by) values ('${ADM}', 'admin', '${ADM}'), ('${ADM2}', 'admin', '${ADM}'), ('${PADM}', 'admin', '${ADM}');`,
  );
});
afterAll(async () => {
  await db?.close?.();
});

describe("표 직접 접근·권한", () => {
  it.each(["anon", "authenticated", "service_role"] as const)("%s는 세 표를 직접 읽거나 쓸 수 없다", async (role) => {
    for (const t of ["member_api_keys", "member_channel_accounts", "member_channel_account_secrets"]) {
      expect((await run(db, role, ADM, `select * from public.${t}`)).ok).toBe(false);
    }
    expect((await run(db, role, ADM, `insert into public.member_api_keys (owner_id, provider, key_version, aad_version, ciphertext, nonce, auth_tag) values ('${ADM}', 'gemini_api_key', 1, 1, '${CT}', '${NONCE}', '${TAG}')`)).ok).toBe(false);
  });

  it("anon·authenticated는 함수 실행 권한 없음, service_role만", async () => {
    const fns = [
      "member_api_key_save(uuid, text, integer, integer, text, text, text)", "member_api_key_delete(uuid, text)", "member_api_key_list(uuid)",
      "member_api_key_read(uuid, text)", "member_channel_account_save(uuid, text, text, text, jsonb, text[], timestamptz, text, text, integer, integer, text, text, text)",
      "member_channel_account_list(uuid, text)", "member_channel_account_read_secret(uuid, uuid)", "member_channel_account_update(uuid, uuid, text, jsonb, boolean)",
      "member_channel_account_mark_reconnect(uuid, uuid, text)", "member_channel_account_delete(uuid, uuid)",
    ];
    for (const f of fns) {
      const r = await rows(`select has_function_privilege('anon', 'public.${f}', 'execute') a, has_function_privilege('authenticated', 'public.${f}', 'execute') b, has_function_privilege('service_role', 'public.${f}', 'execute') c`);
      expect([f, r[0]]).toEqual([f, { a: false, b: false, c: true }]);
    }
    const priv = await rows(`select has_function_privilege('service_role', 'private.member_channel_settings_valid(jsonb)', 'execute') a`);
    expect(priv[0]).toEqual({ a: false });
  });

  it("승인 관리자만: 미승인 관리자·일반 회원은 거절", async () => {
    for (const who of [PADM, MEM]) {
      expect(await svcErr("member_api_key_save", [who, "gemini_api_key", 1, 1, CT, NONCE, TAG])).toBe("42501");
      expect(await svcErr("member_channel_account_list", [who, null])).toBe("42501");
      expect(await svcErr("member_api_key_read", [who, "gemini_api_key"])).toBe("42501");
    }
  });
});

describe("계정별 API 키", () => {
  it("저장·바꾸기·목록(값 없음)·읽기·지우기, 감사 기록", async () => {
    const a = (await svc("member_api_key_save", [ADM, "google_client_id", 1, 1, CT, NONCE, TAG])) as J;
    expect(a.provider).toBe("google_client_id");
    await svc("member_api_key_save", [ADM, "google_client_id", 2, 1, CT, NONCE, TAG]);
    const list = (await svc("member_api_key_list", [ADM])) as J[];
    expect(list.map((k) => k.provider)).toEqual(["google_client_id"]);
    expect(JSON.stringify(list)).not.toContain(CT);
    expect(((await svc("member_api_key_read", [ADM, "google_client_id"])) as J).key_version).toBe(2);
    expect(await svc("member_api_key_read", [ADM, "gemini_api_key"])).toBeNull();
    const audit = await rows(`select action from public.audit_events where target_type = 'member_api_key' and actor_id = $1 order by id`, [ADM]);
    expect(audit.map((x) => x.action)).toEqual(["member_api_key.create", "member_api_key.replace"]);
    expect(JSON.stringify(await rows(`select detail from public.audit_events where target_type = 'member_api_key'`))).not.toContain(CT);
    expect(await svc("member_api_key_delete", [ADM, "google_client_id"])).toBe(true);
    expect(await svc("member_api_key_delete", [ADM, "google_client_id"])).toBe(false);
    expect(await svc("member_api_key_list", [ADM])).toEqual([]);
  });

  it("모르는 provider·깨진 봉투는 거절", async () => {
    expect(await svcErr("member_api_key_save", [ADM, "stripe_secret", 1, 1, CT, NONCE, TAG])).toBe("22023");
    expect(await svcErr("member_api_key_save", [ADM, "gemini_api_key", 1, 1, "평문키", NONCE, TAG])).toBe("22023");
    expect(await svcErr("member_api_key_save", [ADM, "gemini_api_key", 1, 2, CT, NONCE, TAG])).toBe("22023");
  });

  it("다른 계정의 키는 보이지도 읽히지도 않음(같은 provider라도 따로)", async () => {
    await svc("member_api_key_save", [ADM, "perplexity_api_key", 1, 1, CT, NONCE, TAG]);
    expect(await svc("member_api_key_list", [ADM2])).toEqual([]);
    expect(await svc("member_api_key_read", [ADM2, "perplexity_api_key"])).toBeNull();
    expect(await svc("member_api_key_delete", [ADM2, "perplexity_api_key"])).toBe(false);
    expect(((await svc("member_api_key_list", [ADM])) as J[]).map((k) => k.provider)).toEqual(["perplexity_api_key"]);
  });
});

describe("계정별 채널 연결", () => {
  it("여섯 채널 저장, 목록에 비밀 없음(has_secret만), 다른 채널 프로그램도 같은 목록을 읽음", async () => {
    const wp = await saveAcc(ADM, "wordpress", "wonderfulodyssey", { site_url: "https://wonderfulodyssey.mycafe24.com", site_name: "원더풀", default_category_id: 3, post_status: "draft" });
    const bl = await saveAcc(ADM, "blogger", "1234567890", { blog_id: "777", blog_name: "구글 블로그", blog_url: "https://x.blogspot.com" }, true, "me@example.test");
    for (const ch of ["threads", "instagram", "naver_blog", "tistory"]) await saveAcc(ADM, ch, `${ch}-acc`, {}, ch !== "tistory");
    expect([wp.is_default, wp.has_secret, bl.label]).toEqual([true, true, "me@example.test"]);
    const all = (await svc("member_channel_account_list", [ADM, null])) as J[];
    expect(all.map((x) => x.channel).sort()).toEqual(["blogger", "instagram", "naver_blog", "threads", "tistory", "wordpress"]);
    expect(all.find((x) => x.channel === "tistory")!.has_secret).toBe(false);
    expect(JSON.stringify(all)).not.toContain(CT);
    const onlyWp = (await svc("member_channel_account_list", [ADM, "wordpress"])) as J[];
    expect((onlyWp[0]!.settings as J).site_url).toBe("https://wonderfulodyssey.mycafe24.com");
  });

  it("다른 계정은 목록·비밀·수정·삭제 모두 불가", async () => {
    const mine = ((await svc("member_channel_account_list", [ADM, "wordpress"])) as J[])[0]!;
    expect(await svc("member_channel_account_list", [ADM2, null])).toEqual([]);
    expect(await svc("member_channel_account_read_secret", [ADM2, mine.id])).toBeNull();
    expect(await svc("member_channel_account_update", [ADM2, mine.id, "가로채기", null, true])).toBeNull();
    expect(await svc("member_channel_account_mark_reconnect", [ADM2, mine.id, "manual"])).toBe(false);
    expect(await svc("member_channel_account_delete", [ADM2, mine.id])).toBe(false);
    const sec = (await svc("member_channel_account_read_secret", [ADM, mine.id])) as J;
    expect([sec.ciphertext, (sec.account as J).id]).toEqual([CT, mine.id]);
  });

  it("같은 외부 계정 다시 저장 = 같은 행 갱신(다시 연결 표시 풀림), 비밀 없이 저장하면 기존 비밀 유지", async () => {
    const before = ((await svc("member_channel_account_list", [ADM, "blogger"])) as J[])[0]!;
    expect(await svc("member_channel_account_mark_reconnect", [ADM, before.id, "provider_auth"])).toBe(true);
    expect((((await svc("member_channel_account_list", [ADM, "blogger"])) as J[])[0]!).needs_reconnect).toBe(true);
    const again = await saveAcc(ADM, "blogger", "1234567890", { blog_id: "888" }, false);
    expect([again.id, again.needs_reconnect, again.has_secret, (again.settings as J).blog_id]).toEqual([before.id, false, true, "888"]);
  });

  it("비밀처럼 보이는 설정 키·모르는 채널·큰 설정은 거절", async () => {
    for (const bad of [{ access_token: "x" }, { app_password: "x" }, { client_secret: "x" }, { "Site Url": "x" }, { api_key_hint: "x" }]) {
      expect(await svcErr("member_channel_account_save", [ADM, "wordpress", "w2", null, JSON.stringify(bad), [], null, null, null, null, null, null, null, null])).toBe("22023");
    }
    expect(await svcErr("member_channel_account_save", [ADM, "youtube", "y", null, "{}", [], null, null, null, null, null, null, null, null])).toBe("22023");
    expect(await svcErr("member_channel_account_save", [ADM, "wordpress", "w3", null, JSON.stringify({ note: "x".repeat(9000) }), [], null, null, null, null, null, null, null, null])).toBe("22023");
    expect(await svcErr("member_channel_account_save", [ADM, "wordpress", "w4", null, "[]", [], null, null, null, null, null, null, null, null])).toBe("22023");
  });

  it("채널마다 기본 연결 하나: 두 번째는 기본 아님, 기본 바꾸기, 기본 지우면 남은 것이 기본", async () => {
    const second = await saveAcc(ADM, "wordpress", "second-site", { site_url: "https://two.example.test" });
    expect(second.is_default).toBe(false);
    const moved = (await svc("member_channel_account_update", [ADM, second.id, "둘째", null, true])) as J;
    expect([moved.is_default, moved.label]).toEqual([true, "둘째"]);
    const list = (await svc("member_channel_account_list", [ADM, "wordpress"])) as J[];
    expect(list.filter((x) => x.is_default).map((x) => x.id)).toEqual([second.id]);
    expect(await svc("member_channel_account_delete", [ADM, second.id])).toBe(true);
    const after = (await svc("member_channel_account_list", [ADM, "wordpress"])) as J[];
    expect(after.map((x) => [x.external_id, x.is_default])).toEqual([["wonderfulodyssey", true]]);
    expect((await rows(`select count(*)::int n from public.member_channel_account_secrets where account_id = $1`, [second.id]))[0]!.n).toBe(0);
    const audit = await rows(`select action from public.audit_events where target_type = 'member_channel_account' and target_id = $1 order by id`, [second.id]);
    expect(audit.map((x) => x.action)).toEqual(["member_channel_account.create", "member_channel_account.update", "member_channel_account.delete"]);
  });

  it("기본 연결 두 개는 DB가 막음(동시 저장 대비 유일 색인)", async () => {
    const r = await run(db, null, null, `update public.member_channel_accounts set is_default = true where owner_id = '${ADM}' and channel = 'threads' and external_id <> 'threads-acc'`);
    expect(r.ok).toBe(true);
    await saveAcc(ADM, "threads", "threads-2");
    const dup = await run(db, null, null, `update public.member_channel_accounts set is_default = true where owner_id = '${ADM}' and channel = 'threads'`);
    expect(dup.ok).toBe(false);
  });
});

describe("앱 코드(core)를 실제 DB에 붙여 암호화 저장·읽기", () => {
  const k1 = Buffer.alloc(32, 7).toString("base64");
  const k2 = Buffer.alloc(32, 9).toString("base64");
  const client = {
    async rpc(fn: string, args: Record<string, unknown>) {
      const names = Object.keys(args);
      try {
        const vals = names.map((n) => (args[n] !== null && typeof args[n] === "object" && !Array.isArray(args[n]) ? JSON.stringify(args[n]) : args[n]));
        return { data: await svc(fn, vals), error: null };
      } catch (e) {
        return { data: null, error: { code: (e as { code?: string }).code } };
      }
    },
  };
  const mk = async (actor: string, keyring = `v1:${k1}`, fallback: string | null = null) => {
    const core = await import("@/server/member-channels/core");
    const { parseKeyring } = await import("@/server/distribution/connections/crypto");
    const deps = {
      resolveActor: async () => ({ ok: true as const, actorId: actor }),
      getClient: () => client,
      getKeyring: () => parseKeyring(keyring),
      fallbackKey: async () => fallback,
    };
    return { core, deps };
  };

  it("키: 평문은 DB에 없고, 내 키가 공용 키보다 먼저, 다른 계정·키 없음이면 공용 키", async () => {
    const { core, deps } = await mk(ADM2, `v1:${k1}`, "fallback-key-0000");
    expect(await core.readMemberApiKey(deps, ADM2, "gemini_api_key")).toBe("fallback-key-0000");
    expect(await core.saveMemberApiKey(deps, "gemini_api_key", "  AIzaSy-mine-1234  ")).toEqual({ ok: true });
    const raw = await rows(`select ciphertext from public.member_api_keys where owner_id = $1`, [ADM2]);
    expect(JSON.stringify(raw)).not.toContain("AIzaSy-mine-1234");
    expect(await core.readMemberApiKey(deps, ADM2, "gemini_api_key")).toBe("AIzaSy-mine-1234");
    const st = await core.listMemberApiKeys(deps);
    expect(st.ok && st.keys.find((k) => k.provider === "gemini_api_key")!.mine).toBe(true);
    expect(st.ok && st.keys.find((k) => k.provider === "openai_api_key")!.mine).toBe(false);
    // 봉투를 다른 계정 행으로 옮겨 붙이면 AAD가 달라 풀리지 않고 공용 키로 내려간다
    await exec(db, `insert into public.member_api_keys select '${ADM}', provider, key_version, aad_version, ciphertext, nonce, auth_tag, now(), now() from public.member_api_keys where owner_id = '${ADM2}' and provider = 'gemini_api_key' on conflict (owner_id, provider) do update set ciphertext = excluded.ciphertext, nonce = excluded.nonce, auth_tag = excluded.auth_tag`);
    expect(await core.readMemberApiKey(deps, ADM, "gemini_api_key")).toBe("fallback-key-0000");
    // 키링이 바뀌어 옛 키가 없으면 풀리지 않음(공용 키로)
    const other = await mk(ADM2, `v2:${k2}`, null);
    expect(await other.core.readMemberApiKey(other.deps, ADM2, "gemini_api_key")).toBeNull();
    // 이전 키를 키링에 같이 두면 다시 풀림
    const both = await mk(ADM2, `v2:${k2},v1:${k1}`, null);
    expect(await both.core.readMemberApiKey(both.deps, ADM2, "gemini_api_key")).toBe("AIzaSy-mine-1234");
  });

  it("연결: 비밀 봉투 저장·읽기, 채널·외부 번호에 묶여 다른 연결로 옮기면 안 풀림", async () => {
    const { core, deps } = await mk(ADM2);
    const s = await core.saveMyChannelAccount(deps, { channel: "blogger", externalId: "g-sub-1", label: "me", settings: { blog_id: "42" }, secret: { access_token: "ya29.token-abc", refresh_token: "1//refresh-xyz" } });
    expect(s.ok).toBe(true);
    const id = s.ok ? s.account.id : "";
    expect(JSON.stringify(await rows(`select * from public.member_channel_account_secrets where account_id = $1`, [id]))).not.toContain("ya29");
    expect((await core.readChannelSecret(deps, ADM2, id))?.secret).toEqual({ access_token: "ya29.token-abc", refresh_token: "1//refresh-xyz" });
    const t = await core.saveMyChannelAccount(deps, { channel: "wordpress", externalId: "site-x", settings: {} , secret: { app_password: "abcd efgh" } });
    const tid = t.ok ? t.account.id : "";
    await exec(db, `update public.member_channel_account_secrets d set ciphertext = s.ciphertext, nonce = s.nonce, auth_tag = s.auth_tag from public.member_channel_account_secrets s where d.account_id = '${tid}' and s.account_id = '${id}'`);
    expect(await core.readChannelSecret(deps, ADM2, tid)).toBeNull();
    expect(await core.readChannelSecret(deps, ADM, id)).toBeNull();
    const list = await core.listChannelAccounts(deps, "blogger");
    expect(list.ok && list.accounts.map((a) => [a.externalId, a.hasSecret, a.settings.blog_id])).toEqual([["g-sub-1", true, "42"]]);
  });

  it("입력 막기: 비밀 이름 설정 키·모르는 provider·짧은 키는 DB 부르기 전에 거절, 키링 없으면 not_configured, 권한 없음은 forbidden", async () => {
    const { core, deps } = await mk(ADM2);
    expect(await core.saveMyChannelAccount(deps, { channel: "wordpress", externalId: "s", settings: { access_token: "x" } })).toEqual({ ok: false, reason: "invalid_input" });
    expect(await core.saveMemberApiKey(deps, "stripe", "abcdefgh")).toEqual({ ok: false, reason: "invalid_input" });
    expect(await core.saveMemberApiKey(deps, "gemini_api_key", "ab")).toEqual({ ok: false, reason: "invalid_input" });
    const none = await mk(ADM2, "");
    expect(await none.core.saveMemberApiKey(none.deps, "gemini_api_key", "abcdefgh")).toEqual({ ok: false, reason: "not_configured" });
    const p = await mk(PADM);
    expect(await p.core.saveMemberApiKey(p.deps, "gemini_api_key", "abcdefgh")).toEqual({ ok: false, reason: "forbidden" });
    const denied = { ...deps, resolveActor: async () => ({ ok: false as const, reason: "not_admin" as never }) };
    expect(await core.listChannelAccounts(denied)).toEqual({ ok: false, reason: "forbidden" });
  });
});

describe("구글 블로거 되살림(20261212130100_kit_blogger.sql)", () => {
  it("wba_posts가 blogger 글을 받고, 그 밖의 플랫폼은 거절", async () => {
    const ins = (p: string) => run(db, null, null, `insert into public.wba_posts (user_id, platform) values ('${ADM}', '${p}')`);
    expect((await ins("blogger")).ok).toBe(true);
    expect((await ins("wordpress")).ok).toBe(true);
    expect((await ins("tistory")).ok).toBe(false);
  });

  it("blogger 스위치는 처음 꺼짐이고, 전역과 둘 다 켜야 열림. 기존 읽기(네 행)는 그대로", async () => {
    const sw = await rows(`select scope, live_enabled, reason from public.distribution_runtime_controls where scope = 'blogger'`);
    expect(sw).toEqual([{ scope: "blogger", live_enabled: false, reason: "initial: closed" }]);
    const base = (await svc("distribution_get_live_controls", [ADM])) as J[];
    expect(base.map((c) => c.scope)).toEqual(["global", "blog", "threads", "instagram"]);
    const gate = async () => (await rows(`select public.publish_hub_live_gate('blogger') g`))[0]!.g;
    await svc("distribution_set_live_control", [ADM, "blogger", true, 1, "시험"]);
    expect(await gate()).toBe(false);
    await svc("distribution_set_live_control", [ADM, "global", true, 1, "시험"]);
    expect(await gate()).toBe(true);
    await svc("distribution_set_live_control", [ADM, "global", false, 2, "시험 끔"]);
    await svc("distribution_set_live_control", [ADM, "blogger", false, 2, "시험 끔"]);
    expect(await gate()).toBe(false);
  });
});
