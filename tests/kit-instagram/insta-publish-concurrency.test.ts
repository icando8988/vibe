/**
 * R2B(BE-INSTA-PUBLISH-SAFETY-R2B, Claude-master msg_02352c8f680f): 동시에 두 번 눌러도 인스타그램 게시는 한 번만.
 * 실제 publish-core(조건부 잡기)를 쓰고, 인스타그램에 보내는 함수만 흉내 내 횟수를 센다.
 * 가짜 DB는 글 상태를 실제로 기억하고, 조건(eq·in)이 붙은 update를 그 순간 상태로 판정한다.
 * 쓰레드: 결과 확인 필요 글 수정 막기, 영어 실패 문구 한국어 안내.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  publishes: 0,
  accountError: null as Error | null,
  /** 상태 읽기(select status, single) 직후 한 번 부르는 끼어들기(다른 창이 그 사이에 바꾼 것 흉내) */
  afterRead: null as null | (() => void),
}));

function fakeClient() {
  return {
    from: (table: string) => {
      const filters: Array<(r: Row) => boolean> = [];
      let patch: Row | null = null;
      let wantRow = false;
      const chain: Record<string, unknown> = {};
      chain.select = () => { wantRow = true; return chain; };
      chain.order = () => chain;
      chain.eq = (k: string, v: unknown) => { filters.push((r) => r[k] === v); return chain; };
      chain.in = (k: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[k])); return chain; };
      chain.update = (v: Row) => { patch = v; return chain; };
      const exec = () => {
        if (table === "insta_post_slides") return { data: [{ image_url: "https://x.test/1.png" }], error: null };
        const hit = [...db.rows.values()].filter((r) => filters.every((f) => f(r)));
        if (patch) {
          for (const r of hit) Object.assign(r, patch, { updated_at: new Date().toISOString() });
          return { data: wantRow ? (hit[0] ? { id: hit[0].id } : null) : null, error: null };
        }
        const data = hit[0] ? { ...hit[0] } : null;
        if (db.afterRead) { const f = db.afterRead; db.afterRead = null; f(); }
        return { data, error: data ? null : { message: "no rows" } };
      };
      // 한 박자 쉬고 실행: 두 요청이 번갈아 진행되게
      const run = () => new Promise<ReturnType<typeof exec>>((res) => setTimeout(() => res(exec()), 0));
      chain.single = () => run();
      chain.maybeSingle = () => run();
      chain.then = (resolve: (v: unknown) => void, reject: (e: unknown) => void) => run().then(resolve, reject);
      return chain;
    },
  };
}

vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw Object.assign(new Error("REDIRECT"), { to }); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/server/kit-instagram/lib/access", () => ({ requireProgramAccess: async () => ({ id: "u1" }) }));
vi.mock("@/server/kit-instagram/lib/instagram/memberAccount", () => ({
  getInstaAccountForUser: async () => {
    if (db.accountError) throw db.accountError;
    return { ig_user_id: "1784", access_token: "T", auth_method: "facebook_login" };
  },
}));
vi.mock("@/server/kit-instagram/lib/posts/dispatch", () => ({ dispatchScheduledPostsForUser: async () => [] }));
vi.mock("@/server/kit-instagram/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/server/kit-instagram/lib/posts/memberScheduler", () => ({
  ensureMemberSchedulerRunning: async () => undefined, memberCronjobKey: async () => null, memberSchedulerMode: async () => "platform", platformSchedulerEnabled: () => true,
}));
vi.mock("@/server/kit-instagram/lib/supabase/server", () => ({ createClient: async () => fakeClient() }));
vi.mock("@/server/kit-instagram/lib/instagram/client", async (orig) => ({
  ...(await orig<typeof import("@/server/kit-instagram/lib/instagram/client")>()),
  publishInstagramPost: async () => {
    db.publishes += 1;
    await new Promise((r) => setTimeout(r, 5));
    return { mediaId: "M1", permalink: "https://instagram.test/p/1" };
  },
  publishInstagramCarousel: async () => { db.publishes += 1; return { mediaId: "M1", permalink: "" }; },
}));

const actions = () => import("@/server/kit-instagram/lib/actions/posts");
const putPost = (status: string) => db.rows.set("p1", { id: "p1", user_id: "u1", status, caption: "c", hashtags: [], updated_at: "2026-12-09T09:00:00Z", error_message: null });
const form = () => { const f = new FormData(); f.set("postId", "p1"); return f; };
const editForm = (mode: string) => { const f = new FormData(); f.set("caption", "새 글"); f.set("publishMode", mode); f.set("postType", "feed"); return f; };

beforeEach(() => {
  db.rows.clear();
  db.publishes = 0;
  db.accountError = null;
  db.afterRead = null;
});

// 무거운 모듈을 미리 불러 둔다(첫 시험이 불러오기 시간을 떠안아 바쁠 때 기본 5초를 넘던 흔들림 막기, BE-TEST-FLAKY-TIMING).
beforeAll(async () => {
  await import("@/server/kit-instagram/lib/actions/posts");
  await import("@/kits/threads/lib/actions/posts");
}, 60_000);

describe("인스타 지금 게시: 동시에 두 번 → 게시 1번", () => {
  it.each(["draft", "failed"])("%s 글을 두 창에서 동시에 지금 게시", async (status) => {
    putPost(status);
    const { publishNowAction } = await actions();
    const r = await Promise.allSettled([publishNowAction(form()), publishNowAction(form())]);
    expect(r.map((x) => x.status)).toEqual(["rejected", "rejected"]); // 둘 다 글 화면으로 이동(redirect)
    expect(db.publishes).toBe(1);
    expect(db.rows.get("p1")!.status).toBe("published");
  });

  it("빠른 세 번 누름도 게시 1번", async () => {
    putPost("draft");
    const { publishNowAction } = await actions();
    await Promise.allSettled([publishNowAction(form()), publishNowAction(form()), publishNowAction(form())]);
    expect(db.publishes).toBe(1);
  });

  it("계정 읽기 오류가 나도 다른 창이 잡은 「게시 중」 글을 실패로 덮어쓰지 않는다", async () => {
    putPost("draft");
    db.afterRead = () => { db.rows.get("p1")!.status = "publishing"; }; // 읽은 직후 다른 창이 잡음
    db.accountError = new Error("인스타그램 계정을 연결해주세요.");
    const { publishNowAction } = await actions();
    await expect(publishNowAction(form())).rejects.toThrow("REDIRECT");
    expect(db.rows.get("p1")!.status).toBe("publishing");
    expect(db.publishes).toBe(0);
  });

  it("계정 읽기 오류는 아직 아무도 안 잡은 글이면 실패로 적는다(예전과 같음)", async () => {
    putPost("draft");
    db.accountError = new Error("인스타그램 계정을 연결해주세요.");
    const { publishNowAction } = await actions();
    await expect(publishNowAction(form())).rejects.toThrow("REDIRECT");
    expect(db.rows.get("p1")).toMatchObject({ status: "failed", error_message: "인스타그램 계정을 연결해주세요." });
  });
});

describe("인스타 수정 뒤 지금 게시", () => {
  it("동시에 두 번 저장하며 지금 게시 → 게시 1번", async () => {
    putPost("draft");
    const { updatePostAction } = await actions();
    await Promise.allSettled([updatePostAction("p1", {} as never, editForm("now")), updatePostAction("p1", {} as never, editForm("now"))]);
    expect(db.publishes).toBe(1);
    expect(db.rows.get("p1")!.status).toBe("published");
  });

  it("읽은 뒤 다른 창이 게시를 시작했으면 「게시 중」을 임시저장으로 되돌리지 않고 거절, 게시 0번", async () => {
    putPost("draft");
    db.afterRead = () => { db.rows.get("p1")!.status = "publishing"; };
    const { updatePostAction } = await actions();
    expect(await updatePostAction("p1", {} as never, editForm("now"))).toEqual({ error: "게시 완료되었거나 게시 중·결과 확인이 필요한 글은 수정할 수 없습니다." });
    expect(db.rows.get("p1")!.status).toBe("publishing");
    expect(db.publishes).toBe(0);
  });
});

describe("쓰레드", () => {
  it("영어 실패 문구는 한국어 안내로, 모르는 문구와 빈 값은 그대로", async () => {
    const { threadsErrorMessageForDisplay } = await import("@/kits/threads/lib/posts/error-message");
    expect(threadsErrorMessageForDisplay("Threads owner is no longer an approved administrator")).toBe(
      "글 주인의 관리자 권한이 없어 예약 게시를 멈췄습니다. 게시는 보내지 않았습니다. 관리자 권한을 다시 받은 뒤 다시 예약해 주세요.",
    );
    expect(threadsErrorMessageForDisplay("scheduled Threads post requires an active owned connection")).toMatch(/^Threads 연결이 끊겼거나/);
    expect(threadsErrorMessageForDisplay("Meta 오류 문구")).toBe("Meta 오류 문구");
    expect(threadsErrorMessageForDisplay(null)).toBeNull();
  });

  it("글 화면의 실패 사유 상자는 한국어 안내 함수를 거친다", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/app/admin/automation/threads/posts/[id]/page.tsx", "utf8");
    expect(src).toContain("<p className=\"mt-1\">{threadsErrorMessageForDisplay(post.error_message)}</p>");
  });
});
