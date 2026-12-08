/**
 * R2B(Claude-master msg_02352c8f680f 3번): 쓰레드 글 수정은 결과 확인 필요(publish_unknown) 글을 막는다(인스타와 같음).
 * 읽은 뒤 예약 실행이 잡았거나 상태가 바뀐 글도 덮어쓰지 않는다. DB 오류 영어 문구는 한국어 안내로 돌려준다.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  row: null as Row | null,
  updates: [] as Row[],
  updateError: null as { message: string } | null,
  afterRead: null as null | (() => void),
  noAccount: false,
  publishThrows: null as Error | null,
  onThrow: null as null | (() => void),
  publishes: 0,
}));

vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw Object.assign(new Error("REDIRECT"), { to }); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/kits/threads/lib/access", () => ({ requireProgramAccess: async () => ({ id: "u1" }) }));
vi.mock("@/kits/threads/lib/posts/publish-core", () => ({
  publishPost: async () => { if (db.publishThrows) { db.onThrow?.(); throw db.publishThrows; } db.publishes += 1; return { success: true }; },
}));
vi.mock("@/kits/threads/lib/posts/dispatch", () => ({ dispatchScheduledPostsForUser: async () => [] }));
vi.mock("@/kits/threads/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/kits/threads/lib/threads/memberAccount", () => ({
  getThreadsAccountForUser: async () => (db.noAccount ? null : { connection_id: "c1", access_token: "T", threads_user_id: "t1" }),
}));
vi.mock("@/kits/threads/lib/posts/memberScheduler", () => ({
  ensureMemberSchedulerRunning: async () => undefined, memberCronjobKey: async () => null, memberSchedulerMode: async () => "platform", platformSchedulerEnabled: () => true,
}));
vi.mock("@/kits/threads/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const filters: Array<(r: Row) => boolean> = [];
      let patch: Row | null = null;
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (k: string, v: unknown) => { filters.push((r) => r[k] === v); return chain; };
      chain.in = (k: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[k])); return chain; };
      chain.update = (v: Row) => { patch = v; return chain; };
      const exec = () => {
        const r = db.row;
        const hit = r && filters.every((f) => f(r)) ? r : null;
        if (patch) {
          if (db.updateError) return { data: null, error: db.updateError };
          if (hit) { db.updates.push(patch); Object.assign(hit, patch); }
          return { data: hit ? { id: hit.id } : null, error: null };
        }
        const data = hit ? { ...hit } : null;
        if (db.afterRead) { const f = db.afterRead; db.afterRead = null; f(); }
        return { data, error: null };
      };
      chain.single = async () => exec();
      chain.maybeSingle = async () => exec();
      chain.then = (res: (v: unknown) => void) => res(exec());
      return chain;
    },
  }),
}));

const BLOCKED = { error: "게시 완료되었거나 게시 중·결과 확인이 필요한 글은 수정할 수 없습니다." };
const edit = () => { const f = new FormData(); f.set("content", "고친 글"); f.set("publishMode", "draft"); return f; };
const actions = () => import("@/kits/threads/lib/actions/posts");

beforeEach(() => {
  db.row = null;
  db.updates.length = 0;
  db.updateError = null;
  db.afterRead = null;
  db.noAccount = false;
  db.publishThrows = null;
  db.onThrow = null;
  db.publishes = 0;
});

// 무거운 모듈을 미리 불러 둔다(첫 시험이 불러오기 시간을 떠안아 바쁠 때 기본 5초를 넘던 흔들림 막기, BE-TEST-FLAKY-TIMING).
beforeAll(async () => {
  await import("@/kits/threads/lib/actions/posts");
}, 60_000);

describe("쓰레드 글 수정 막기", () => {
  it.each(["publish_unknown", "publishing", "published"])("%s 글은 고칠 수 없다(저장 0번)", async (status) => {
    db.row = { id: "p1", user_id: "u1", status };
    const { updatePostAction } = await actions();
    expect(await updatePostAction("p1", {} as never, edit())).toEqual(BLOCKED);
    expect(db.updates).toEqual([]);
  });

  it.each(["draft", "scheduled", "failed"])("%s 글은 고칠 수 있다(임시저장으로)", async (status) => {
    db.row = { id: "p1", user_id: "u1", status };
    const { updatePostAction } = await actions();
    await expect(updatePostAction("p1", {} as never, edit())).rejects.toThrow("REDIRECT");
    expect(db.updates).toEqual([expect.objectContaining({ status: "draft", content: "고친 글", error_message: null })]);
  });

  it.each(["publishing", "publish_unknown"])("읽은 뒤 %s로 바뀐 글은 덮어쓰지 않고 거절", async (changed) => {
    db.row = { id: "p1", user_id: "u1", status: "scheduled" };
    db.afterRead = () => { db.row!.status = changed; };
    const { updatePostAction } = await actions();
    expect(await updatePostAction("p1", {} as never, edit())).toEqual(BLOCKED);
    expect(db.updates).toEqual([]);
    expect(db.row!.status).toBe(changed);
  });

  it("저장 때 DB가 낸 영어 문구는 한국어 안내로 돌려준다", async () => {
    db.row = { id: "p1", user_id: "u1", status: "draft" };
    db.updateError = { message: "scheduled Threads post requires an active owned connection" };
    const { updatePostAction } = await actions();
    expect(await updatePostAction("p1", {} as never, edit())).toEqual({ error: "Threads 연결이 끊겼거나 만료되어 예약할 수 없습니다. Threads를 다시 연결한 뒤 예약해 주세요." });
  });
});

describe("R2C: 지금 게시 실패 기록은 아직 안 잡힌 글에만(다른 창의 「게시 중」을 failed로 덮지 않음)", () => {
  const nowForm = () => { const f = new FormData(); f.set("postId", "p1"); return f; };

  it("지금 게시: 읽은 직후 다른 창이 게시를 시작했고 이 창은 계정 읽기 실패 → 「게시 중」 그대로", async () => {
    db.row = { id: "p1", user_id: "u1", status: "draft", content: "글", image_url: null };
    db.afterRead = () => { db.row!.status = "publishing"; };
    db.noAccount = true;
    const { publishNowAction } = await actions();
    await expect(publishNowAction(nowForm())).rejects.toThrow("REDIRECT");
    expect(db.row!.status).toBe("publishing");
    expect(db.updates.some((u) => u.status === "failed")).toBe(false);
    expect(db.publishes).toBe(0);
  });

  it.each(["draft", "failed"])("지금 게시: 아무도 안 잡은 %s 글은 계정 읽기 실패를 예전처럼 failed로 적는다", async (status) => {
    db.row = { id: "p1", user_id: "u1", status, content: "글", image_url: null };
    db.noAccount = true;
    const { publishNowAction } = await actions();
    await expect(publishNowAction(nowForm())).rejects.toThrow("REDIRECT");
    expect(db.row).toMatchObject({ status: "failed", error_message: "먼저 Threads 계정을 연결해주세요." });
  });

  it("수정 뒤 지금 게시: 저장 뒤 다른 창이 잡았고 이 창에서 오류가 나도 「게시 중」 그대로", async () => {
    db.row = { id: "p1", user_id: "u1", status: "draft" };
    // 저장(draft) 뒤 다른 창이 「게시 중」으로 잡았고, 이 창의 게시 호출은 예상 밖 오류를 던진다
    db.onThrow = () => { db.row!.status = "publishing"; };
    db.publishThrows = new Error("예상 밖 오류");
    const { updatePostAction } = await actions();
    const f = new FormData(); f.set("content", "고친 글"); f.set("publishMode", "now");
    await expect(updatePostAction("p1", {} as never, f)).rejects.toThrow("REDIRECT");
    expect(db.row!.status).toBe("publishing");
  });

  it("같은 경우라도 아직 draft면 예전처럼 failed로 적는다", async () => {
    db.row = { id: "p1", user_id: "u1", status: "draft" };
    db.publishThrows = new Error("예상 밖 오류");
    const { updatePostAction } = await actions();
    const f = new FormData(); f.set("content", "고친 글"); f.set("publishMode", "now");
    await expect(updatePostAction("p1", {} as never, f)).rejects.toThrow("REDIRECT");
    expect(db.row).toMatchObject({ status: "failed", error_message: "예상 밖 오류" });
  });

  it("세 곳 모두 조건 없는 실패 기록이 남아 있지 않다", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/kits/threads/lib/actions/posts.ts", "utf8");
    expect(src).not.toContain(`update({ status: "failed", error_message: message }).eq("id",`);
    expect(src.split("await markFailedIfNotClaimed(").length - 1).toBe(3);
  });
});
