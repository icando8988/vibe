/**
 * 인스타 게시 안전 장치 R2 — 즉시 게시 동작(BE-INSTA-PUBLISH-SAFETY, Claude-master msg_de66f7ff0b21).
 * 게시 중(멈춤 포함)·결과 모름(publish_unknown)은 바로 게시하지 않고, 「안 올라감 확인 — 다시 게시」로만 조건부로 한 번 보낸다. 수정도 막는다.
 * 게시 핵심(publishPost)과 DB는 흉내.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// ── 4. 즉시 게시 동작(actions) ──
const act = vi.hoisted(() => ({
  post: null as Record<string, unknown> | null,
  publishCalls: [] as Array<Record<string, unknown>>,
  updates: [] as Array<Record<string, unknown>>,
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw Object.assign(new Error("REDIRECT"), { to }); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/server/kit-instagram/lib/access", () => ({ requireProgramAccess: async () => ({ id: "u1" }) }));
vi.mock("@/server/kit-instagram/lib/instagram/memberAccount", () => ({
  getInstaAccountForUser: async () => ({ ig_user_id: "1784", access_token: "T", auth_method: "facebook_login" }),
}));
vi.mock("@/server/kit-instagram/lib/posts/dispatch", () => ({ dispatchScheduledPostsForUser: async () => [] }));
vi.mock("@/server/kit-instagram/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/server/kit-instagram/lib/posts/memberScheduler", () => ({
  ensureMemberSchedulerRunning: async () => undefined, memberCronjobKey: async () => null, memberSchedulerMode: async () => "platform", platformSchedulerEnabled: () => true,
}));
vi.mock("@/server/kit-instagram/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "single", "maybeSingle"]) chain[m] = () => chain;
      chain.update = (v: Record<string, unknown>) => { act.updates.push(v); return chain; };
      chain.then = (resolve: (v: unknown) => void) => resolve({ data: act.post, error: null });
      return chain;
    },
  }),
}));
vi.mock("@/server/kit-instagram/lib/posts/publish-core", async (orig) => ({
  ...(await orig<typeof import("@/server/kit-instagram/lib/posts/publish-core")>()),
  publishPost: async (p: Record<string, unknown>) => { act.publishCalls.push(p); return { success: true }; },
}));

// 무거운 모듈을 미리 불러 둔다(첫 시험이 불러오기 시간을 떠안아 바쁠 때 기본 5초를 넘던 흔들림 막기, BE-TEST-FLAKY-TIMING).
beforeAll(async () => {
  await import("@/server/kit-instagram/lib/actions/posts");
}, 60_000);

describe("4. 즉시 게시 동작", () => {
  const now = Date.parse("2026-12-09T10:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const form = () => { const f = new FormData(); f.set("postId", "p1"); return f; };
  const actions = () => import("@/server/kit-instagram/lib/actions/posts");
  beforeEach(() => {
    act.publishCalls.length = 0;
    act.updates.length = 0;
    vi.spyOn(Date, "now").mockReturnValue(now);
  });

  it.each([
    ["publish_unknown", ago(1_000), false],
    ["publishing(멈춤 7분)", ago(420_000), false],
    ["publishing(진행 중 1분)", ago(60_000), false],
    ["published", ago(1_000), false],
    ["scheduled", ago(1_000), false],
    ["draft", ago(1_000), true],
    ["failed", ago(1_000), true],
  ])("바로 게시: %s → 게시 %s", async (label, updatedAt, expected) => {
    act.post = { id: "p1", status: label.split("(")[0], updated_at: updatedAt, caption: "c", hashtags: [] };
    const { publishNowAction } = await actions();
    await expect(publishNowAction(form())).rejects.toThrow("REDIRECT");
    expect(act.publishCalls.length > 0).toBe(expected);
    // R2B: 바로 게시도 draft·failed에서 조건부로 잡는다(동시 두 번이면 한 번만)
    if (expected) expect(act.publishCalls[0]!.claimFrom).toEqual({ statuses: ["draft", "failed"] });
  });

  it.each([
    ["publish_unknown", ago(1_000), { statuses: ["publish_unknown"] }],
    ["publishing", ago(420_000), { statuses: ["publishing"], updatedAt: ago(420_000) }],
    ["publishing", ago(300_000), null], // 5분: 아직 멈춤 아님(360초 기준)
    ["failed", ago(1_000), null],
    ["draft", ago(1_000), null],
  ])("확인 뒤 다시 게시: %s(%s) → 조건부 잡기 %j", async (status, updatedAt, claim) => {
    act.post = { id: "p1", status, updated_at: updatedAt, caption: "c", hashtags: [] };
    const { retryUnknownPublishAction } = await actions();
    await expect(retryUnknownPublishAction(form())).rejects.toThrow("REDIRECT");
    if (claim) expect(act.publishCalls).toEqual([expect.objectContaining({ claimFrom: claim })]);
    else expect(act.publishCalls).toEqual([]);
  });

  it("결과 모름 글은 고칠 수 없다(고쳐서 다시 게시되는 길 막음)", async () => {
    act.post = { status: "publish_unknown" };
    const { updatePostAction } = await actions();
    const f = new FormData();
    f.set("caption", "새 글"); f.set("publishMode", "draft"); f.set("postType", "feed");
    expect(await updatePostAction("p1", {} as never, f)).toEqual({ error: "게시 완료되었거나 게시 중·결과 확인이 필요한 글은 수정할 수 없습니다." });
    expect(act.updates).toEqual([]);
  });
});
