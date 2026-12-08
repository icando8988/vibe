/**
 * 쓰레드 키트 게시 안전 장치(BE-THREADS-PUBLISH-SAFETY, Claude-master msg_de66f7ff0b21).
 * 1. 게시 성공 뒤 글 주소 조회가 끊겨도 게시 성공으로 기록(예전에는 실패 → 다시 게시 → 중복 게시).
 * 2. 10분 넘게 「게시 중」에 멈춘 글은 publish_unknown(다시 보내지 않음).
 * 3. 실행 마감까지 130초가 안 남으면 마지막 게시를 보내지 않고 예약으로 되돌림. 마지막 게시 120초 그대로.
 * 4. 앞 단계 시간 제한(컨테이너 30초, 상태 묻기 15초, 글 주소 15초).
 * 네트워크 없음: fetch·DB 모두 흉내. 끊긴 단계마다 기록 상태(complete 인자·되돌리기 update)를 단언한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Op = { table: string; ops: Array<[string, unknown[]]> };
const h = vi.hoisted(() => ({
  rpcCalls: [] as Array<{ fn: string; params: Record<string, unknown> }>,
  claimRows: [] as unknown[],
  tableOps: [] as Op[],
  selectRows: [] as Array<{ id: string; user_id: string }>,
  deferRows: [] as Array<{ id: string; error_message: string | null }>,
  updateResult: ((() => ({ data: { id: "x" }, error: null })) as (op: Op) => { data: unknown; error: unknown }),
}));

vi.mock("@/server/distribution/blog/service", () => ({
  getServiceRpcClient: () => ({
    rpc: async (fn: string, params: Record<string, unknown>) => {
      h.rpcCalls.push({ fn, params });
      if (fn === "kit_threads_claim_due_posts") return { data: h.claimRows, error: null };
      return { data: true, error: null };
    },
  }),
}));
vi.mock("@/server/distribution/connections/crypto", () => ({ loadKeyring: () => ({}) }));
vi.mock("@/server/distribution/connections/service", () => ({
  readCredentialForWorker: async () => ({
    status: "ok",
    credential: { token: { reveal: () => "tok" }, providerAccountId: "ig-1", connectionId: "c1", rowVersion: 1 },
  }),
  markReauthRequired: async () => ({ ok: true }),
}));
vi.mock("@/kits/threads/lib/posts/publish-gate", () => ({ threadsPublishEnabled: async () => true }));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseServiceClient: () => ({
    from: (table: string) => {
      const op: Op = { table, ops: [] };
      h.tableOps.push(op);
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "update", "eq", "lt", "like", "limit", "maybeSingle"]) {
        chain[m] = (...args: unknown[]) => {
          op.ops.push([m, args]);
          return chain;
        };
      }
      chain.then = (resolve: (v: unknown) => void) => {
        const isUpdate = op.ops.some(([m]) => m === "update");
        resolve(isUpdate ? h.updateResult(op) : { data: op.ops.some(([m]) => m === "like") ? h.deferRows : h.selectRows, error: null });
      };
      return chain;
    },
  }),
}));

const client = () => import("@/kits/threads/lib/threads/client");
const dispatch = () => import("@/kits/threads/lib/posts/kit-dispatch");

type Init = RequestInit & { signal?: AbortSignal };
type Step = (url: string, init: Init) => Response | Promise<Response>;
const timeoutError = () => new DOMException("시간 초과", "TimeoutError");
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

/** 단계별 응답을 정하는 가짜 fetch. 부른 주소와 signal 유무를 남긴다. */
function stubFetch(steps: { container?: Step; status?: Step; publish?: Step; permalink?: Step }) {
  const calls: Array<{ url: string; signal: boolean }> = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: Init = {}) => {
    const url = String(input).replace(/\?.*/, "");
    calls.push({ url, signal: init.signal instanceof AbortSignal });
    if (url.endsWith("/threads")) return (steps.container ?? (() => ok({ id: "C1" })))(url, init);
    if (url.endsWith("/threads_publish")) return (steps.publish ?? (() => ok({ id: "POST1" })))(url, init);
    if (url.endsWith("/C1")) return (steps.status ?? (() => ok({ status: "FINISHED" })))(url, init);
    if (url.endsWith("/POST1")) return (steps.permalink ?? (() => ok({ permalink: "https://www.threads.net/@a/post/1" })))(url, init);
    throw new Error(`예상 못 한 요청 ${url}`);
  });
  return calls;
}
const published = (calls: Array<{ url: string }>) => calls.filter((c) => c.url.endsWith("/threads_publish")).length;

beforeEach(() => {
  h.rpcCalls.length = 0;
  h.tableOps.length = 0;
  h.selectRows = [];
  h.deferRows = [];
  h.claimRows = [];
  h.updateResult = () => ({ data: { id: "x" }, error: null });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("publishThreadsPost: 끊긴 단계마다 결과", () => {
  it.each([
    ["네트워크 끊김", () => { throw new TypeError("fetch failed"); }],
    ["시간 초과", () => { throw timeoutError(); }],
    ["5xx", () => new Response("{}", { status: 503 })],
    ["본문 깨짐", () => new Response("<html>", { status: 200 })],
    ["주소 없음", () => ok({})],
  ] as Array<[string, Step]>)("게시 성공 뒤 글 주소 조회 %s → 게시 성공, 주소만 비움(마지막 게시 1번)", async (_n, permalink) => {
    const calls = stubFetch({ permalink });
    const { publishThreadsPost } = await client();
    await expect(publishThreadsPost({ accessToken: "t", threadsUserId: "u", text: "글" })).resolves.toEqual({ threadsPostId: "POST1", permalink: undefined });
    expect(published(calls)).toBe(1);
  });

  it("컨테이너 만들기 시간 초과 → 준비 안내 오류, 마지막 게시 안 보냄", async () => {
    const calls = stubFetch({ container: () => { throw timeoutError(); } });
    const { publishThreadsPost, THREADS_PREPARE_TIMEOUT_MESSAGE, isThreadsPublishOutcomeUnknown } = await client();
    const err = await publishThreadsPost({ accessToken: "t", threadsUserId: "u", text: "글" }).catch((e) => e);
    expect(err.message).toBe(THREADS_PREPARE_TIMEOUT_MESSAGE);
    expect(isThreadsPublishOutcomeUnknown(err)).toBe(false);
    expect(published(calls)).toBe(0);
  });

  it("상태 묻기가 한 번 끊겨도 마감 안에서 다시 묻고 게시", async () => {
    let n = 0;
    const calls = stubFetch({ status: () => { if (n++ === 0) throw timeoutError(); return ok({ status: "FINISHED" }); } });
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void) => { fn(); return 0; }) as never);
    const { publishThreadsPost } = await client();
    await expect(publishThreadsPost({ accessToken: "t", threadsUserId: "u", text: "글", imageUrl: "https://x.test/a.jpg" })).resolves.toMatchObject({ threadsPostId: "POST1" });
    expect(calls.filter((c) => c.url.endsWith("/C1"))).toHaveLength(2);
    expect(published(calls)).toBe(1);
  });

  it("마지막 게시 응답 2xx인데 본문 깨짐 → 결과 모름(다시 보내지 않음)", async () => {
    const calls = stubFetch({ publish: () => new Response("<html>", { status: 200 }) });
    const { publishThreadsPost, isThreadsPublishOutcomeUnknown } = await client();
    expect(isThreadsPublishOutcomeUnknown(await publishThreadsPost({ accessToken: "t", threadsUserId: "u", text: "글" }).catch((e) => e))).toBe(true);
    expect(published(calls)).toBe(1);
  });

  it("마감까지 130초 미만 → 마지막 게시 안 보냄(NotSent), 130초 이상 → 보냄", async () => {
    const { publishThreadsPost, isThreadsPublishNotSent, isThreadsPublishOutcomeUnknown } = await client();
    let calls = stubFetch({});
    const err = await publishThreadsPost({ accessToken: "t", threadsUserId: "u", text: "글", deadlineAt: Date.now() + 129_000 }).catch((e) => e);
    expect(isThreadsPublishNotSent(err)).toBe(true);
    expect(isThreadsPublishOutcomeUnknown(err)).toBe(false);
    expect(published(calls)).toBe(0);
    calls = stubFetch({});
    await expect(publishThreadsPost({ accessToken: "t", threadsUserId: "u", text: "글", deadlineAt: Date.now() + 131_000 })).resolves.toMatchObject({ threadsPostId: "POST1" });
    expect(published(calls)).toBe(1);
  });

  it("모든 단계 요청에 시간 제한(signal)이 붙고 값은 30·15·120·15초", async () => {
    const calls = stubFetch({});
    const timeouts: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => { timeouts.push(ms); return real(ms); });
    const { publishThreadsPost } = await client();
    await publishThreadsPost({ accessToken: "t", threadsUserId: "u", text: "글", imageUrl: "https://x.test/a.jpg" });
    expect(calls.map((c) => c.signal)).toEqual([true, true, true, true]);
    expect(timeouts).toEqual([30_000, 15_000, 120_000, 15_000]);
  });
});

describe("예약 실행: 끊긴 단계마다 기록 상태", () => {
  const item = (id: string) => ({ post_id: id, owner_id: "owner-1", connection_id: "c1", content: "글", image_url: null, video_filename: null });
  const completes = () => h.rpcCalls.filter((c) => c.fn === "kit_threads_complete_post").map((c) => c.params);
  const updates = () => h.tableOps.filter((o) => o.ops.some(([m]) => m === "update"));

  it("글 주소 조회 끊김 → published 기록(성공, 결과 모름 아님, 게시 id 저장) — 다시 게시할 수 없는 상태", async () => {
    h.claimRows = [item("p1")];
    stubFetch({ permalink: () => { throw new TypeError("fetch failed"); } });
    const { dispatchKitScheduledPosts } = await dispatch();
    expect(await dispatchKitScheduledPosts(null, 10)).toEqual([{ postId: "p1", success: true }]);
    expect(completes()).toEqual([expect.objectContaining({ p_post_id: "p1", p_success: true, p_external_post_id: "POST1", p_permalink: null, p_outcome_unknown: false })]);
  });

  it("마지막 게시 시간 초과 → publish_unknown 기록(결과 모름)", async () => {
    h.claimRows = [item("p1")];
    stubFetch({ publish: () => { throw timeoutError(); } });
    const { dispatchKitScheduledPosts } = await dispatch();
    await dispatchKitScheduledPosts(null, 10);
    expect(completes()).toEqual([expect.objectContaining({ p_success: false, p_outcome_unknown: true })]);
  });

  it("컨테이너 시간 초과 → 보통 실패(failed) 기록, 마지막 게시 안 보냄", async () => {
    h.claimRows = [item("p1")];
    const calls = stubFetch({ container: () => { throw timeoutError(); } });
    const { dispatchKitScheduledPosts } = await dispatch();
    const { THREADS_PREPARE_TIMEOUT_MESSAGE } = await client();
    await dispatchKitScheduledPosts(null, 10);
    expect(completes()).toEqual([expect.objectContaining({ p_success: false, p_outcome_unknown: false, p_error_message: THREADS_PREPARE_TIMEOUT_MESSAGE })]);
    expect(published(calls)).toBe(0);
  });

  it("앞 단계가 오래 걸려 마감 130초 미만 → 게시 안 보내고 예약으로 되돌림, 다음 글은 시작 전에 되돌림", async () => {
    h.claimRows = [item("p1"), item("p2")];
    let clock = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const calls = stubFetch({ container: () => { clock += 200_000; return ok({ id: "C1" }); } });
    const { dispatchKitScheduledPosts } = await dispatch();
    const r = await dispatchKitScheduledPosts(null, 10);
    expect(r.map((x) => x.success)).toEqual([false, false]);
    expect(published(calls)).toBe(0);
    expect(calls.filter((c) => c.url.endsWith("/threads"))).toHaveLength(1); // 두 번째 글은 컨테이너도 만들지 않음
    expect(completes()).toEqual([]);
    const rel = updates().filter((o) => o.ops.some(([m, a]) => m === "update" && (a[0] as { status: string }).status === "scheduled"));
    expect(rel).toHaveLength(2);
    for (const o of rel) {
      expect(o.ops).toEqual(expect.arrayContaining([["eq", ["status", "publishing"]], ["eq", ["dispatch_worker_id", expect.stringMatching(/^threads-kit-/)]]]));
    }
  });

  it("예약으로 되돌리기 실패면 보통 실패(failed)로 남김(결과 모름 아님)", async () => {
    h.claimRows = [item("p1")];
    let clock = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    stubFetch({ container: () => { clock += 200_000; return ok({ id: "C1" }); } });
    h.updateResult = () => ({ data: null, error: { message: "check_violation" } });
    const { dispatchKitScheduledPosts } = await dispatch();
    await dispatchKitScheduledPosts(null, 10);
    expect(completes()).toEqual([expect.objectContaining({ p_success: false, p_outcome_unknown: false })]);
  });
});

describe("멈춘 「게시 중」 정리", () => {
  it("10분 넘은 글만 publish_unknown으로, 한 건씩·조건 걸어 바꿈(실패한 건은 건너뜀)", async () => {
    h.selectRows = [{ id: "s1", user_id: "o1" }, { id: "s2", user_id: "o2" }, { id: "s3", user_id: "o3" }];
    h.updateResult = (op) => (op.ops.some(([m, a]) => m === "eq" && a[0] === "id" && a[1] === "s2") ? { data: null, error: { message: "not admin" } } : { data: { id: "x" }, error: null });
    const { sweepStuckPublishing, KIT_STUCK_PUBLISHING_MESSAGE } = await dispatch();
    const now = Date.parse("2026-12-09T10:00:00Z");
    expect(await sweepStuckPublishing(null, now)).toBe(2);
    const cutoff = "2026-12-09T09:50:00.000Z";
    const [sel, ...ups] = h.tableOps;
    expect(sel!.ops).toEqual(expect.arrayContaining([["eq", ["status", "publishing"]], ["lt", ["updated_at", cutoff]]]));
    expect(ups).toHaveLength(3);
    for (const o of ups) {
      expect(o.ops[0]).toEqual(["update", [{ status: "publish_unknown", error_message: KIT_STUCK_PUBLISHING_MESSAGE, dispatch_worker_id: null }]]);
      expect(o.ops).toEqual(expect.arrayContaining([["eq", ["status", "publishing"]], ["lt", ["updated_at", cutoff]]]));
    }
  });

  it("회원 실행이면 그 회원 글만, 예약 실행 시작 때 먼저 정리", async () => {
    const { dispatchKitScheduledPosts } = await dispatch();
    await dispatchKitScheduledPosts("owner-9", 10);
    expect(h.tableOps[0]!.ops).toEqual(expect.arrayContaining([["eq", ["user_id", "owner-9"]]]));
    expect(h.rpcCalls[0]!.fn).toBe("kit_threads_claim_due_posts");
  });

  it("정리 중 오류가 나도 예약 실행은 계속", async () => {
    const { sweepStuckPublishing } = await dispatch();
    h.selectRows = null as never;
    expect(await sweepStuckPublishing(null)).toBe(0);
  });
});

describe("R1B: 마감 부족으로 되돌린 횟수 제한(3번 넘으면 failed)", () => {
  const item = (id: string) => ({ post_id: id, owner_id: "owner-1", connection_id: "c1", content: "글", image_url: null, video_filename: "https://x.test/v.mp4" });
  const completes = () => h.rpcCalls.filter((c) => c.fn === "kit_threads_complete_post").map((c) => c.params);
  const releases = () => h.tableOps
    .map((o) => o.ops.find(([m]) => m === "update")?.[1][0] as { status?: string; error_message?: string | null } | undefined)
    .filter((u): u is { status: string; error_message: string | null } => u?.status === "scheduled");

  /** 영상 처리가 오래 걸려 매 실행 마지막 게시 직전에 130초가 모자라는 실행 한 번 */
  async function slowRun() {
    h.rpcCalls.length = 0;
    h.tableOps.length = 0;
    h.claimRows = [item("v1")];
    let clock = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const calls = stubFetch({ container: () => { clock += 165_000; return ok({ id: "C1" }); } });
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void) => { fn(); return 0; }) as never);
    const { dispatchKitScheduledPosts } = await dispatch();
    const r = await dispatchKitScheduledPosts(null, 10);
    vi.restoreAllMocks();
    return { r, calls };
  }

  it("영상이 매번 165초 걸려도 1/3·2/3·3/3으로 미루고, 네 번째에 failed+안내 — 마지막 게시는 한 번도 안 보냄", async () => {
    const { deferralMessage, KIT_DEFERRAL_GIVE_UP_MESSAGE } = await dispatch();
    let totalPublish = 0;
    for (let n = 1; n <= 3; n++) {
      const { r, calls } = await slowRun();
      totalPublish += published(calls);
      expect(r).toEqual([{ postId: "v1", success: false, errorMessage: "다음 실행으로 미뤘습니다." }]);
      expect(releases()).toEqual([expect.objectContaining({ status: "scheduled", error_message: deferralMessage(n) })]);
      expect(completes()).toEqual([]);
      h.deferRows = [{ id: "v1", error_message: deferralMessage(n) }]; // 다음 실행 전 DB 상태(claim 전에 읽음)
    }
    const { r, calls } = await slowRun();
    totalPublish += published(calls);
    expect(r).toEqual([{ postId: "v1", success: false, errorMessage: KIT_DEFERRAL_GIVE_UP_MESSAGE }]);
    expect(releases()).toEqual([]);
    expect(completes()).toEqual([expect.objectContaining({ p_post_id: "v1", p_success: false, p_outcome_unknown: false, p_error_message: KIT_DEFERRAL_GIVE_UP_MESSAGE })]);
    expect(totalPublish).toBe(0);
  });

  it("앞 글 때문에 시작도 못 하고 되돌린 글은 세지 않고 표시만 그대로", async () => {
    const { deferralMessage } = await dispatch();
    h.claimRows = [item("a"), item("b")];
    h.deferRows = [{ id: "b", error_message: deferralMessage(2) }];
    let clock = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    stubFetch({ container: () => { clock += 200_000; return ok({ id: "C1" }); } });
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void) => { fn(); return 0; }) as never);
    const { dispatchKitScheduledPosts } = await dispatch();
    await dispatchKitScheduledPosts(null, 10);
    expect(releases().map((u) => u.error_message)).toEqual([deferralMessage(1), deferralMessage(2)]); // a는 처음 1, b는 2 그대로
  });

  it("되돌리기 실패면 횟수와 상관없이 보통 failed(결과 모름 아님)", async () => {
    h.updateResult = () => ({ data: null, error: { message: "check_violation" } });
    const { r } = await slowRun();
    expect(r[0]!.success).toBe(false);
    expect(completes()).toEqual([expect.objectContaining({ p_success: false, p_outcome_unknown: false })]);
  });

  it("횟수 읽기: claim 전에, 예약 글 중 표시 있는 것만(회원 실행은 그 회원만), 표시 해석", async () => {
    const { readDeferrals, deferralCount, deferralMessage, dispatchKitScheduledPosts } = await dispatch();
    expect([deferralCount(deferralMessage(2)), deferralCount("[마감 미룸 x/3]"), deferralCount("다른 오류"), deferralCount(null)]).toEqual([2, 0, 0, 0]);
    h.deferRows = [{ id: "p1", error_message: deferralMessage(3) }, { id: "p2", error_message: "다른 오류" }];
    const m = await readDeferrals("owner-9");
    expect([...m.entries()]).toEqual([["p1", { count: 3, message: deferralMessage(3) }]]);
    const q = h.tableOps.at(-1)!.ops;
    expect(q).toEqual(expect.arrayContaining([["eq", ["status", "scheduled"]], ["like", ["error_message", "[마감 미룸 %"]], ["eq", ["user_id", "owner-9"]]]));
    h.tableOps.length = 0;
    h.rpcCalls.length = 0;
    await dispatchKitScheduledPosts(null, 10);
    const likeAt = h.tableOps.findIndex((o) => o.ops.some(([mm]) => mm === "like"));
    expect(likeAt).toBeGreaterThanOrEqual(0);
    expect(h.rpcCalls[0]!.fn).toBe("kit_threads_claim_due_posts");
  });

  it("글을 고쳐 다시 저장하면 표시를 지운다(다시 예약하면 처음부터)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/kits/threads/lib/actions/posts.ts", "utf8");
    expect(src).toContain("      connection_id: account?.connection_id ?? null,\n      error_message: null, // R1B");
  });
});

describe("R2B: 미룸 표시 규칙을 순수 파일로 떼어 냄(동작 변화 0)", () => {
  it("deferral-mark.ts는 서버 전용이 아니고 서버 모듈을 불러오지 않는다(화면에서 가져다 쓸 수 있음)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/kits/threads/lib/posts/deferral-mark.ts", "utf8");
    // import 문이 하나도 없다(server-only, 서버 모듈, node 모듈 모두 불러오지 않음)
    expect(src).not.toMatch(/^\s*import\b/m);
    expect(src).not.toMatch(/require\(/);
  });

  it("kit-dispatch가 내보내는 이름은 순수 파일의 것과 같은 것", async () => {
    const mark = await import("@/kits/threads/lib/posts/deferral-mark");
    const kd = await dispatch();
    expect(kd.deferralMessage).toBe(mark.deferralMessage);
    expect(kd.deferralCount).toBe(mark.deferralCount);
    expect(kd.KIT_MAX_DEADLINE_DEFERRALS).toBe(mark.KIT_MAX_DEADLINE_DEFERRALS);
    expect(kd.KIT_DEFERRAL_GIVE_UP_MESSAGE).toBe(mark.KIT_DEFERRAL_GIVE_UP_MESSAGE);
  });

  it("표시 글자와 읽기 결과는 R1B 때와 똑같다", async () => {
    const { deferralMessage, deferralCount, DEFERRAL_MARK_LIKE, KIT_MAX_DEADLINE_DEFERRALS } = await import("@/kits/threads/lib/posts/deferral-mark");
    expect(KIT_MAX_DEADLINE_DEFERRALS).toBe(3);
    expect(deferralMessage(2)).toBe("[마감 미룸 2/3] 미디어 처리가 오래 걸려 게시를 보내지 않고 다음 예약 실행으로 미뤘습니다.");
    expect(DEFERRAL_MARK_LIKE).toBe("[마감 미룸 %");
    expect([1, 2, 3].map((n) => deferralCount(deferralMessage(n)))).toEqual([1, 2, 3]);
    expect([deferralCount(" [마감 미룸 2/3]"), deferralCount("[마감 미룸 2]"), deferralCount(undefined), deferralCount(3)]).toEqual([0, 0, 0, 0]);
  });
});
