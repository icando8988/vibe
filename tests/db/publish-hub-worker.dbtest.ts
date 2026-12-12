/**
 * 발행 허브 H3 발행기(worker.ts)를 실제 DB 함수(PGlite)와 함께: 임대 → 스위치 → 막는 조건 → 어댑터 → 결과 기록.
 * 바깥 요청 0(어댑터는 가짜, 워드프레스는 메모리 안 가짜 서버). 비밀값 없음.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";
import { runBatch, runOnce, type Adapter, type WorkerDeps } from "@/server/publish-hub/worker";
import type { HubRpc } from "@/server/publish-hub/core";
import { publishToWordpress, type FetchLike } from "@/server/publish-hub/wordpress";
import type { WordpressPreview } from "@/server/publish-hub/transform";
import { naverAdapter, type KitPorts } from "@/server/publish-hub/kit-adapters";

const ADMIN = "00000000-0000-4000-8000-0000000000a8";
const OTHER_ADMIN = "00000000-0000-4000-8000-0000000000a9";
let db: Db;

/** 이름 붙인 인자로 service_role 실행(PostgREST와 같은 모양: 함수 하나 = 트랜잭션 하나). */
function rpcOf(d: Db): HubRpc {
  return {
    async rpc(fn, args) {
      if (!/^(publish_hub|distribution)_[a-z_]+$/.test(fn)) throw new Error("bad fn");
      const keys = Object.keys(args);
      const vals = keys.map((k) => {
        const v = args[k];
        return Array.isArray(v) ? `{${v.join(",")}}` : v ?? null;
      });
      const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) r`;
      await d.exec("begin");
      try {
        await d.exec("set local role service_role");
        const r = await d.query(sql, vals);
        await d.exec("commit");
        return { data: r.rows[0]?.r ?? null, error: null };
      } catch (e) {
        await d.exec("rollback");
        return { data: null, error: { message: (e as Error).message } };
      }
    },
  };
}
const rpc = () => rpcOf(db);
const call = async (fn: string, args: Record<string, unknown>) => (await rpc().rpc(fn, args)).data as Record<string, unknown>;
const row = async (id: string) => (await run(db, null, null, "select status, final_attempts, resend_approvals, external_id, external_url, error_code, lease_owner, kit_ref from public.publish_hub_targets where id = $1", [id])).rows[0]!;

async function newItem(): Promise<string> {
  const r = await call("publish_hub_save_item", { p_actor_id: ADMIN, p_item_id: null, p_expected_version: null, p_title: "원더풀 1일차", p_body_html: "<p>본문</p>", p_summary: "소개", p_tags: ["여행"], p_images: "[]", p_cover_index: null, p_link_url: null });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return (r.item as { id: string }).id;
}
async function queued(platform: string, preview: unknown, scheduledAt: string | null = null): Promise<string> {
  const itemId = await newItem();
  const t = await call("publish_hub_save_target", { p_actor_id: ADMIN, p_item_id: itemId, p_platform: platform, p_preview: JSON.stringify(preview), p_expected_version: null });
  expect(t.ok, JSON.stringify(t)).toBe(true);
  const q = await call("publish_hub_queue", { p_actor_id: ADMIN, p_item_id: itemId, p_platforms: [platform], p_scheduled_at: scheduledAt });
  expect(q.ok, JSON.stringify(q)).toBe(true);
  return (t.target as { id: string }).id;
}
const WP: WordpressPreview = { title: "원더풀 1일차", content_html: "<p>본문</p>", excerpt: "소개", tags: [], images: [], featured_index: null };
const TH = { text: "쓰레드 글", image: null };
const TS = { title: "티스토리 시험", content_html: "<p>본문</p>", tags: [] };

async function tistoryRequest(targetId: string) {
  const result = await run(db, null, null, "select item_id, version from public.publish_hub_targets where id = $1", [targetId]);
  const row = result.rows[0]!;
  return { actorId: ADMIN, itemId: String(row.item_id), targetId, expectedVersion: Number(row.version) };
}

async function switches(scope: string, on: boolean) {
  const cur = (await run(db, null, null, "select version from public.distribution_runtime_controls where scope = $1", [scope])).rows[0]!.version as number;
  const r = await call("distribution_set_live_control", { p_actor_id: ADMIN, p_scope: scope, p_enabled: on, p_expected_version: cur, p_reason: "시험" });
  expect(r).toBeTruthy();
}
const deps = (adapters: WorkerDeps["adapters"], workerId = "hub-worker:t1"): WorkerDeps => ({ getClient: rpc, workerId, leaseSeconds: 60, adapters });
async function drain() {
  // 앞 시험이 남긴 대기 줄 정리(다른 시험에 섞이지 않게)
  await db.exec("update public.publish_hub_targets set status = 'cancelled' where status = 'queued'");
}

beforeAll(async () => {
  db = await freshDb();
  await exec(db, `insert into auth.users (id, email_confirmed_at) values ('${ADMIN}', now());
    update public.profiles set approval_status = 'approved' where id = '${ADMIN}';
    insert into public.role_assignments (user_id, role) values ('${ADMIN}', 'admin');`);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("발행기", () => {
  it("대기 줄 없으면 idle, 설정 없으면 error", async () => {
    expect(await runOnce(deps({}))).toEqual({ kind: "idle" });
    expect(await runOnce({ ...deps({}), getClient: () => null })).toEqual({ kind: "error", message: "not_configured" });
  });

  it("스위치 꺼짐 → 어댑터 안 부르고 보내기 전 실패(표시 0)", async () => {
    await drain();
    const id = await queued("threads", TH);
    const a = vi.fn<Adapter>();
    expect(await runOnce(deps({ threads: a }))).toMatchObject({ kind: "done", status: "failed", errorCode: "SWITCH_OFF" });
    expect(a).not.toHaveBeenCalled();
    expect(await row(id)).toMatchObject({ status: "failed", final_attempts: 0, lease_owner: null });
  });

  it("켜면: 표시 1회 → 올라감 기록(글 번호·키트 행 번호), 같은 실행에서 두 번째 표시는 거절", async () => {
    await drain();
    await switches("global", true);
    await switches("threads", true);
    const id = await queued("threads", TH);
    let second: boolean | null = null;
    const a: Adapter = async (ctx) => {
      expect(ctx.item.title).toBe("원더풀 1일차");
      expect(await ctx.markFinal("kit_42")).toBe(true);
      second = await ctx.markFinal();
      return { status: "published", externalId: "th-1", externalUrl: "https://www.threads.net/@x/post/1" };
    };
    expect(await runOnce(deps({ threads: a }))).toMatchObject({ kind: "done", status: "published", errorCode: null });
    expect(second).toBe(false);
    expect(await row(id)).toMatchObject({ status: "published", final_attempts: 1, external_id: "th-1", kit_ref: "kit_42" });
  });

  it("표시 뒤 예외 = 모름, 표시 전 예외 = 실패, 표시 없이 올라감 주장 = 실패(계약)", async () => {
    await drain();
    const id1 = await queued("threads", TH);
    expect(await runOnce(deps({ threads: async (c) => { await c.markFinal(); throw new Error("boom"); } }))).toMatchObject({ status: "unknown", errorCode: "ADAPTER_ERROR_AFTER_SEND" });
    expect(await row(id1)).toMatchObject({ status: "unknown", final_attempts: 1 });
    const id2 = await queued("threads", TH);
    expect(await runOnce(deps({ threads: async () => { throw new Error("boom"); } }))).toMatchObject({ status: "failed", errorCode: "ADAPTER_ERROR" });
    expect(await row(id2)).toMatchObject({ status: "failed", final_attempts: 0 });
    const id3 = await queued("threads", TH);
    expect(await runOnce(deps({ threads: async () => ({ status: "published", externalId: "x", externalUrl: null }) }))).toMatchObject({ status: "failed", errorCode: "ADAPTER_CONTRACT" });
    expect(await row(id3)).toMatchObject({ status: "failed", final_attempts: 0 });
  });

  it("어댑터 없음·미리보기 막힘(쓰레드 500자 넘음)은 보내기 전 실패", async () => {
    await drain();
    await switches("instagram", true);
    await queued("instagram", { caption: "사진 없음", images: [] });
    expect(await runOnce(deps({}))).toMatchObject({ status: "failed", errorCode: expect.stringMatching(/PREVIEW_BLOCKED|ADAPTER_NOT_READY/) });
    const id = await queued("threads", { text: "가".repeat(501), image: null });
    const a = vi.fn<Adapter>();
    const r = await runOnce(deps({ threads: a }));
    expect(r).toMatchObject({ status: "failed" });
    expect(a).not.toHaveBeenCalled();
    expect((await row(id)).final_attempts).toBe(0);
  });

  it("임대를 빼앗기면(다른 일꾼) 표시 거절 → 보내지 않음, 결과도 못 씀", async () => {
    await drain();
    const id = await queued("threads", TH);
    let sent = false;
    const a: Adapter = async (ctx) => {
      await db.exec(`update public.publish_hub_targets set lease_owner = 'hub-worker:other' where id = '${id}'`);
      if (await ctx.markFinal()) sent = true;
      return { status: "failed", errorCode: "LEASE_LOST", errorMessage: "임대 끝" };
    };
    expect(await runOnce(deps({ threads: a }))).toEqual({ kind: "lease_lost", targetId: id });
    expect(sent).toBe(false);
    expect(await row(id)).toMatchObject({ status: "publishing", final_attempts: 0, lease_owner: "hub-worker:other" });
    await db.exec(`update public.publish_hub_targets set status = 'cancelled', lease_owner = null, lease_until = null where id = '${id}'`);
  });

  it("묶음: 줄마다 따로(한 줄 실패가 다음 줄을 막지 않음), 한도 개수에서 멈춤, 바로 발행은 그 줄만", async () => {
    await drain();
    const a = await queued("threads", TH);
    const b = await queued("threads", TH);
    const c = await queued("threads", TH);
    let n = 0;
    const ad: Adapter = async (ctx) => {
      n++;
      if (n === 1) throw new Error("첫 줄 실패");
      await ctx.markFinal();
      return { status: "published", externalId: `th-${n}`, externalUrl: null };
    };
    const out = await runBatch(deps({ threads: ad }), { max: 2, deadlineMs: 60_000 });
    expect(out.map((o) => (o.kind === "done" ? o.status : o.kind))).toEqual(["failed", "published"]);
    expect([(await row(a)).status, (await row(b)).status, (await row(c)).status]).toEqual(["failed", "published", "queued"]);
    const only = await runOnce(deps({ threads: ad }), { targetId: c });
    expect(only).toMatchObject({ kind: "done", targetId: c, status: "published" });
  });

  it("워드프레스 끝까지: 가짜 서버 + 실제 DB, 5xx면 모름, 승인 뒤 다시 보내면 슬러그로 찾아 중복 0", async () => {
    await drain();
    await switches("wordpress", true);
    const id = await queued("wordpress", WP);
    const created: string[] = [];
    let fail = true;
    const fetch: FetchLike = async (url, init) => {
      const u = new URL(url);
      const j = (s: number, b: unknown) => ({ status: s, headers: { get: () => null }, text: async () => JSON.stringify(b) });
      if (u.pathname.endsWith("/wp/v2/posts") && init.method === "GET") return j(200, created.filter((s) => s === u.searchParams.get("slug")).map((s, i) => ({ id: 70 + i, slug: s, link: `https://blog.example.com/?p=${70 + i}` })));
      if (u.pathname.endsWith("/wp/v2/posts") && init.method === "POST") {
        created.push(JSON.parse(String(init.body)).slug);
        return fail ? j(502, {}) : j(201, { id: 99, link: "https://blog.example.com/?p=99" });
      }
      return j(404, {});
    };
    const cfg = { siteUrl: "https://blog.example.com", username: "owner", password: "abcdEFGH1234ijklMNOP5678", postStatus: "draft" as const, defaultCategoryId: null };
    const wp: Adapter = (ctx) => publishToWordpress({ fetch, loadImage: async () => null }, { cfg, targetId: ctx.target.id, preview: ctx.target.preview as WordpressPreview, markFinal: () => ctx.markFinal() });
    expect(await runOnce(deps({ wordpress: wp }))).toMatchObject({ status: "unknown", errorCode: "WP_HTTP_502" });
    expect(await row(id)).toMatchObject({ status: "unknown", final_attempts: 1 });
    // 승인 없이 다시 발행 누름은 안 됨(DB가 막음) → 관리자 승인(사유)
    const ver = (await run(db, null, null, "select version from public.publish_hub_targets where id = $1", [id])).rows[0]!.version;
    const ok = await call("publish_hub_resolve", { p_actor_id: ADMIN, p_target_id: id, p_expected_version: ver, p_action: "approve_resend", p_external_url: null, p_reason: "워드프레스 확인" });
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    fail = false;
    const again = await runOnce(deps({ wordpress: wp }), { targetId: id });
    expect(again).toMatchObject({ status: "published" });
    expect(created).toHaveLength(1); // 이미 올라간 글을 슬러그로 찾아 다시 만들지 않음
    expect(await row(id)).toMatchObject({ status: "published", external_id: "70", final_attempts: 2, resend_approvals: 1 });
  });
});

describe("티스토리 단건 인계", () => {
  it("지정 글만 인계하고 다른 채널의 만료 임대와 다른 대기 글을 그대로 둔다", async () => {
    await drain();
    await switches("global", true);
    await switches("threads", true);
    await switches("tistory", true);
    const expired = await queued("threads", TH);
    const other = await queued("tistory", TS);
    const target = await queued("tistory", TS);
    const handoff = await tistoryRequest(target);
    await db.query("update public.publish_hub_targets set status = 'publishing', lease_owner = 'hub-worker:other', lease_until = now() - interval '1 minute' where id = $1", [expired]);
    const adapter = vi.fn<Adapter>(async (ctx) => {
      const saved = await call("publish_hub_record_handoff", {
        p_target_id: ctx.target.id, p_worker: "hub-worker:t1", p_title: TS.title, p_html: TS.content_html, p_tags: TS.tags,
      });
      expect(saved.ok).toBe(true);
      expect(await ctx.markFinal()).toBe(true);
      return { status: "needs_human" };
    });

    expect(await runOnce(deps({ tistory: adapter }), { handoff })).toMatchObject({ kind: "done", targetId: target, status: "needs_human" });
    expect(await row(target)).toMatchObject({ status: "needs_human", external_url: null });
    const packages = await run(db, null, null, "select target_id, title from public.publish_hub_handoffs where target_id in ($1, $2)", [target, other]);
    expect(packages.rows).toEqual([{ target_id: target, title: TS.title }]);
    expect(await row(expired)).toMatchObject({ status: "publishing", lease_owner: "hub-worker:other" });
    expect(await row(other)).toMatchObject({ status: "queued", lease_owner: null });
    expect(await runOnce(deps({ tistory: adapter }), { handoff })).toEqual({ kind: "error", message: "CONFLICT" });
    expect(adapter).toHaveBeenCalledTimes(1);

    // 기존 배치는 정상적으로 전역 정리를 하고 먼저 대기하던 글을 잡는다.
    const batched = await runBatch(deps({ threads: async () => ({ status: "failed", errorCode: "TEST", errorMessage: "시험" }) }), { max: 1, deadlineMs: 1000 });
    expect(batched[0]).toMatchObject({ kind: "done", targetId: expired });
  });

  it("다른 관리자·플랫폼·예약·오래된 판·꺼진 스위치를 선점 전에 거절한다", async () => {
    await drain();
    await exec(db, `insert into auth.users (id, email_confirmed_at) values ('${OTHER_ADMIN}', now());
      update public.profiles set approval_status = 'approved' where id = '${OTHER_ADMIN}';
      insert into public.role_assignments (user_id, role) values ('${OTHER_ADMIN}', 'admin');`);
    const adapter = vi.fn<Adapter>();
    const worker = deps({ tistory: adapter });
    const unscheduled = await tistoryRequest(await queued("tistory", TS));
    const scheduled = await tistoryRequest(await queued("tistory", TS, new Date(Date.now() + 3_600_000).toISOString()));
    const threads = await tistoryRequest(await queued("threads", TH));
    expect(await runOnce(worker, { handoff: { ...unscheduled, actorId: OTHER_ADMIN } })).toEqual({ kind: "error", message: "NOT_FOUND" });
    expect(await runOnce(worker, { handoff: threads })).toEqual({ kind: "error", message: "NOT_FOUND" });
    expect(await runOnce(worker, { handoff: scheduled })).toEqual({ kind: "error", message: "INVALID_TRANSITION" });
    expect(await runOnce(worker, { handoff: { ...unscheduled, expectedVersion: unscheduled.expectedVersion - 1 } })).toEqual({ kind: "error", message: "CONFLICT" });
    const denied = await run(db, "authenticated", ADMIN, "select public.publish_hub_claim_tistory_handoff($1,$2,$3,$4,'hub-worker:denied',60)", [ADMIN, unscheduled.itemId, unscheduled.targetId, unscheduled.expectedVersion]);
    expect(denied).toMatchObject({ ok: false, code: "42501" });
    await switches("tistory", false);
    expect(await runOnce(worker, { handoff: unscheduled })).toEqual({ kind: "error", message: "SWITCH_OFF" });
    expect(await row(unscheduled.targetId)).toMatchObject({ status: "queued", lease_owner: null });
    expect(adapter).not.toHaveBeenCalled();
  });
});

describe("H2H3 보완", () => {
  it("다: 키트 글 번호 미리 적기 — 임대 주인만, 표시 없이 남고, 다시 실행 때 ctx.target.kitRef로 받음", async () => {
    await drain();
    await switches("global", true);
    await switches("threads", true);
    const id = await queued("threads", TH);
    // 1회차: 번호를 적고 표시 전에 실패
    const first: Adapter = async (ctx) => {
      expect(ctx.target.kitRef).toBeNull();
      expect(await ctx.noteKitRef("55")).toBe(true);
      return { status: "failed", errorCode: "HANDOFF_FAILED", errorMessage: "시험" };
    };
    expect(await runOnce(deps({ threads: first }))).toMatchObject({ status: "failed" });
    expect(await row(id)).toMatchObject({ status: "failed", kit_ref: "55", final_attempts: 0 });
    // 임대 없는 줄에는 못 적음, 모양이 틀린 번호는 오류
    expect(await call("publish_hub_note_kit_ref", { p_target_id: id, p_worker: "hub-worker:t1", p_kit_ref: "66" })).toMatchObject({ ok: false, code: "LEASE_LOST" });
    expect((await rpc().rpc("publish_hub_note_kit_ref", { p_target_id: id, p_worker: "hub-worker:t1", p_kit_ref: "../x" })).error).toBeTruthy();
    expect(await row(id)).toMatchObject({ kit_ref: "55" });
    // 다시 대기열에 넣고 실행하면 적어 둔 번호가 온다
    const itemId = (await run(db, null, null, "select item_id from public.publish_hub_targets where id = $1", [id])).rows[0]!.item_id;
    const q = await call("publish_hub_queue", { p_actor_id: ADMIN, p_item_id: itemId, p_platforms: ["threads"], p_scheduled_at: null });
    expect(q.ok, JSON.stringify(q)).toBe(true);
    let seen: string | null = "";
    const second: Adapter = async (ctx) => {
      seen = ctx.target.kitRef;
      await ctx.markFinal(ctx.target.kitRef);
      return { status: "published", externalId: "th-55", externalUrl: null };
    };
    expect(await runOnce(deps({ threads: second }))).toMatchObject({ status: "published" });
    expect(seen).toBe("55");
    expect(await row(id)).toMatchObject({ status: "published", kit_ref: "55", final_attempts: 1 });
  });

  it("다: 다른 일꾼은 남의 줄에 번호를 적지 못함", async () => {
    await drain();
    const id = await queued("threads", TH);
    let other: unknown = null;
    const a: Adapter = async (ctx) => {
      other = await call("publish_hub_note_kit_ref", { p_target_id: ctx.target.id, p_worker: "hub-worker:other", p_kit_ref: "77" });
      return { status: "failed", errorCode: "X", errorMessage: "시험" };
    };
    await runOnce(deps({ threads: a }));
    expect(other).toMatchObject({ ok: false, code: "LEASE_LOST" });
    expect(await row(id)).toMatchObject({ kit_ref: null });
  });

  it("가: 묶음은 남은 시간이 minRemainingMs 이하면 새 줄을 잡지 않음(줄은 대기 그대로)", async () => {
    await drain();
    const id = await queued("threads", TH);
    const a = vi.fn<Adapter>();
    let t = 0;
    const out = await runBatch(deps({ threads: a }), { max: 5, deadlineMs: 20_000, minRemainingMs: 20_000, now: () => t });
    expect(out).toEqual([]);
    expect(a).not.toHaveBeenCalled();
    expect(await row(id)).toMatchObject({ status: "queued" });
    t = 0;
    const ok = vi.fn<Adapter>(async (ctx) => {
      await ctx.markFinal();
      return { status: "published", externalId: "th-x", externalUrl: null };
    });
    expect(await runBatch(deps({ threads: ok }), { max: 1, deadlineMs: 20_001, minRemainingMs: 20_000, now: () => t })).toHaveLength(1);
  });

  it("R2 중간 1 재현(실제 DB + 실제 naverAdapter + 가짜 키트): 실패 → 미리보기 고침 → 다시 발행 → 넘어간 글 = 고친 내용", async () => {
    await drain();
    await switches("global", true);
    await switches("blog", true);
    // 키트 표 흉내(blog_posts): 인계 전 글만 덮어쓰기·인계
    const kit = new Map<string, { title: string; content: string; handedOff: boolean }>();
    const naver = (): KitPorts["naver"] => ({
      open: async () => true,
      createPost: async (i) => { kit.set("k1", { title: i.title, content: i.contentHtml, handedOff: false }); return "k1"; },
      handoff: async (i) => { const r = kit.get(i.postId); if (!r || r.handedOff) return false; r.handedOff = true; return true; },
      findPost: async (i) => { const r = kit.get(i.postId); return !r ? "missing" : r.handedOff ? "entered" : "ready"; },
      deleteUnhanded: async (i) => { if (!kit.get(i.postId)?.handedOff) kit.delete(i.postId); },
      updateUnhanded: async (i) => { const r = kit.get(i.postId); if (!r || r.handedOff) return false; r.title = i.title; r.content = i.contentHtml; return true; },
      sameContent: async (i) => { const r = kit.get(i.postId)!; return r.title === i.title && r.content === i.contentHtml; },
    });
    const ports = { publicImageUrl: async () => null, deadlineAt: () => Date.now() + 240_000, naver: naver() } as unknown as KitPorts;
    const real = naverAdapter(ports);
    const id = await queued("naver_blog", { title: "옛 제목", content_html: "<p>옛 본문</p>", tags: [] });
    // 1회차: 키트 글 k1을 만들고 번호를 적은 뒤, 표시 전에 임대를 잃음
    const lost: Adapter = (ctx) => real({ ...ctx, markFinal: async () => false });
    expect(await runOnce(deps({ naver_blog: lost }))).toMatchObject({ status: "failed" });
    expect(await row(id)).toMatchObject({ status: "failed", kit_ref: "k1", final_attempts: 0 });
    expect(kit.get("k1")).toMatchObject({ title: "옛 제목", handedOff: false });
    // 관리자가 미리보기를 고쳐 저장(kit_ref는 그대로 남음) → 다시 발행
    const itemId = (await run(db, null, null, "select item_id, version from public.publish_hub_targets where id = $1", [id])).rows[0]!;
    const sv = await call("publish_hub_save_target", { p_actor_id: ADMIN, p_item_id: itemId.item_id, p_platform: "naver_blog", p_preview: JSON.stringify({ title: "고친 제목", content_html: "<p>고친 본문</p>", tags: [] }), p_expected_version: itemId.version });
    expect(sv.ok, JSON.stringify(sv)).toBe(true);
    expect(await row(id)).toMatchObject({ kit_ref: "k1" });
    expect((await call("publish_hub_queue", { p_actor_id: ADMIN, p_item_id: itemId.item_id, p_platforms: ["naver_blog"], p_scheduled_at: null })).ok).toBe(true);
    expect(await runOnce(deps({ naver_blog: real }))).toMatchObject({ status: "needs_human" });
    expect(kit.get("k1")).toEqual({ title: "고친 제목", content: "<p>고친 본문</p>", handedOff: true });
    expect(kit.size).toBe(1);
    expect(await row(id)).toMatchObject({ status: "needs_human", kit_ref: "k1", error_code: null });
    // 실패한 줄의 키트 글을 주인님이 키트 화면에서 직접 넘긴 뒤 미리보기를 고쳐 다시 발행하면:
    // 다시 넘기지 않고(덮어쓰기도 안 함) '예전 내용' 안내가 줄에 남음
    kit.clear();
    const id2 = await queued("naver_blog", { title: "옛 제목", content_html: "<p>옛 본문</p>", tags: [] });
    expect(await runOnce(deps({ naver_blog: lost }))).toMatchObject({ status: "failed" });
    kit.get("k1")!.handedOff = true;
    const r2 = (await run(db, null, null, "select item_id, version from public.publish_hub_targets where id = $1", [id2])).rows[0]!;
    expect((await call("publish_hub_save_target", { p_actor_id: ADMIN, p_item_id: r2.item_id, p_platform: "naver_blog", p_preview: JSON.stringify({ title: "고친 제목", content_html: "<p>옛 본문</p>", tags: [] }), p_expected_version: r2.version })).ok).toBe(true);
    expect((await call("publish_hub_queue", { p_actor_id: ADMIN, p_item_id: r2.item_id, p_platforms: ["naver_blog"], p_scheduled_at: null })).ok).toBe(true);
    expect(await runOnce(deps({ naver_blog: real }))).toMatchObject({ status: "needs_human" });
    expect(kit.get("k1")).toMatchObject({ title: "옛 제목", handedOff: true });
    const last = (await run(db, null, null, "select status, error_code, error_message from public.publish_hub_targets where id = $1", [id2])).rows[0]!;
    expect(last).toMatchObject({ status: "needs_human", error_code: "NAVER_OLD_CONTENT" });
    expect(String(last.error_message)).toContain("예전 내용");
  });
});
