/**
 * 발행 허브 H3 기존 세 곳 어댑터(가짜 키트, 바깥 요청 0) + 예약 실행 비밀 확인.
 */
import { describe, expect, it, vi } from "vitest";
import { instagramAdapter, naverAdapter, threadsAdapter, tistoryAdapter, type KitPorts } from "@/server/publish-hub/kit-adapters";
import type { AdapterContext } from "@/server/publish-hub/worker";
import { isCronAuthorized, summarizeRun } from "@/server/publish-hub/cron-auth";

const ADMIN = "00000000-0000-4000-8000-0000000000a9";
class NotSent extends Error {}
class Unknown extends Error {}

function ports(over: Partial<{ threads: Partial<KitPorts["threads"]>; instagram: Partial<KitPorts["instagram"]>; naver: Partial<KitPorts["naver"]> }> = {}, now = 0, deadline = 300_000): KitPorts {
  return {
    publicImageUrl: async (img) => (img.path.startsWith("hub/") ? `https://store.example.com/sign/${img.path}?t=1` : null),
    deadlineAt: () => deadline,
    now: () => now,
    copyBlogImage: vi.fn(async (_owner, image) => ({ ok: true as const, url: `https://store.example.com/copies/${image.path}` })),
    recordTistoryHandoff: vi.fn(async () => true),
    threads: {
      open: async () => true,
      credential: async () => ({ accessToken: "tok-fake", threadsUserId: "tu-1" }),
      publish: vi.fn(async () => ({ id: "th-9", permalink: "https://www.threads.net/@x/post/9" })),
      isNotSent: (e) => e instanceof NotSent,
      isUnknown: (e) => e instanceof Unknown,
      minTimeMs: 130_000,
      ...over.threads,
    },
    instagram: {
      open: async () => true,
      account: async () => ({ igUserId: "ig-1", accessToken: "tok-fake", authMethod: "facebook_login" }),
      publish: vi.fn(async () => ({ mediaId: "m-1", permalink: "https://www.instagram.com/p/x/" })),
      isUnknown: (e) => e instanceof Unknown,
      isSwitchOff: (e) => e instanceof SwitchOff,
      minTimeMs: 150_000,
      perCarouselImageMs: 8_000,
      ...over.instagram,
    },
    naver: {
      open: async () => true,
      createPost: vi.fn(async () => "123"),
      handoff: vi.fn(async () => true),
      findPost: vi.fn(async () => "missing" as const),
      deleteUnhanded: vi.fn(async () => {}),
      updateUnhanded: vi.fn(async () => true),
      sameContent: vi.fn(async () => true),
      ...over.naver,
    },
  };
}
class SwitchOff extends Error {}

function ctx(platform: "threads" | "instagram" | "naver_blog" | "tistory", preview: unknown, createdBy: string | null = ADMIN, mark = true, kitRef: string | null = null, note = true) {
  const markFinal = vi.fn(async () => mark);
  const noteKitRef = vi.fn(async () => note);
  const c: AdapterContext = {
    target: { id: "t-1", itemId: "i-1", platform, preview: preview as never, version: 2, kitRef },
    item: { id: "i-1", createdBy, title: "원더풀", bodyHtml: "<p>본문</p>", summary: "소개", tags: [], images: [], coverIndex: null, linkUrl: null },
    markFinal,
    noteKitRef,
  };
  return { c, markFinal, noteKitRef };
}

describe("블로그 사진과 티스토리 인계", () => {
  const preview = { title: "제목", content_html: "<p>본문</p>", tags: ["여행"], images: [{ path: "hub/second.jpg" }, { path: "hub/first.jpg", alt: "사진" }] };
  it("네이버에는 원문 순서로 본문 뒤에 붙인 사진을 넘긴다", async () => {
    const p = ports();
    expect(await naverAdapter(p)(ctx("naver_blog", preview).c)).toMatchObject({ status: "needs_human" });
    const call = vi.mocked(p.naver.createPost).mock.calls[0]?.[0];
    expect(call?.contentHtml).toMatch(/<p>본문<\/p>[\s\S]*second\.jpg[\s\S]*first\.jpg/);
  });
  it("티스토리는 사진을 붙여 묶음을 저장한 뒤 수동 발행을 기다린다", async () => {
    const p = ports();
    const { c, markFinal } = ctx("tistory", preview);
    expect(await tistoryAdapter(p)(c)).toEqual({ status: "needs_human" });
    expect(p.recordTistoryHandoff).toHaveBeenCalledWith("t-1", "제목", expect.stringMatching(/second\.jpg[\s\S]*first\.jpg/), ["여행"]);
    expect(p.recordTistoryHandoff).toHaveBeenCalledBefore(markFinal);
  });
  it("사진 복사나 인계 저장이 실패하면 최종 표시를 남기지 않는다", async () => {
    const p = ports();
    vi.mocked(p.copyBlogImage).mockResolvedValueOnce({ ok: false, code: "COPY_CONFLICT", message: "사진 충돌" });
    const naver = ctx("naver_blog", preview);
    expect(await naverAdapter(p)(naver.c)).toMatchObject({ status: "failed", errorCode: "COPY_CONFLICT" });
    expect(p.naver.createPost).not.toHaveBeenCalled();
    expect(naver.markFinal).not.toHaveBeenCalled();
    vi.mocked(p.recordTistoryHandoff).mockResolvedValueOnce(false);
    const tistory = ctx("tistory", preview);
    expect(await tistoryAdapter(p)(tistory.c)).toMatchObject({ status: "failed", errorCode: "HANDOFF_FAILED" });
    expect(tistory.markFinal).not.toHaveBeenCalled();
  });
});

describe("쓰레드", () => {
  const P = { text: "글", image: { path: "hub/a.jpg" } };
  it("확인 → 표시 1회 → 키트 게시(사진 서명 주소·마감 시각)", async () => {
    const p = ports();
    const { c, markFinal } = ctx("threads", P);
    expect(await threadsAdapter(p)(c)).toEqual({ status: "published", externalId: "th-9", externalUrl: "https://www.threads.net/@x/post/9" });
    expect(markFinal).toHaveBeenCalledTimes(1);
    expect(p.threads.publish).toHaveBeenCalledWith({ accessToken: "tok-fake", threadsUserId: "tu-1", text: "글", imageUrls: ["https://store.example.com/sign/hub/a.jpg?t=1"], deadlineAt: 300_000 });
  });
  it("보내기 전 막힘(스위치·계정·사진·남은 시간·만든 사람 없음)은 표시 없이 실패", async () => {
    const cases: [KitPorts, unknown, string | null, string][] = [
      [ports({ threads: { open: async () => false } }), P, ADMIN, "SWITCH_OFF"],
      [ports({ threads: { credential: async () => null } }), P, ADMIN, "NO_ACCOUNT"],
      [ports(), { text: "글", image: { path: "other/a.jpg" } }, ADMIN, "IMAGE_URL"],
      [ports({}, 200_000, 300_000), P, ADMIN, "NO_TIME"],
      [ports(), P, null, "NO_ACTOR"],
    ];
    for (const [p, prev, by, code] of cases) {
      const { c, markFinal } = ctx("threads", prev, by);
      expect(await threadsAdapter(p)(c), code).toMatchObject({ status: "failed", errorCode: code });
      expect(markFinal).not.toHaveBeenCalled();
      expect(p.threads.publish).not.toHaveBeenCalled();
    }
  });
  it("표시 거절이면 보내지 않음, 키트 오류는 모름/보내지 않음(확인)/거절로 나눔", async () => {
    const p = ports();
    const { c } = ctx("threads", P, ADMIN, false);
    expect(await threadsAdapter(p)(c)).toMatchObject({ status: "failed", errorCode: "LEASE_LOST" });
    expect(p.threads.publish).not.toHaveBeenCalled();
    for (const [err, status, code] of [[new Unknown("x"), "unknown", "THREADS_UNKNOWN"], [new NotSent("x"), "failed", "THREADS_NOT_SENT"], [new Error("400 tok-fake"), "failed", "THREADS_FAILED"]] as const) {
      const q = ports({ threads: { publish: async () => { throw err; } } });
      const r = await threadsAdapter(q)(ctx("threads", P).c);
      expect(r).toMatchObject({ status, errorCode: code });
      expect(JSON.stringify(r)).not.toContain("tok-fake");
    }
  });
});

describe("인스타", () => {
  const P = { caption: "글 #여행", images: [{ path: "hub/a.jpg" }, { path: "hub/b.jpg" }] };
  it("확인 → 표시 1회 → 키트 게시(만든 관리자 번호·사진 2장)", async () => {
    const p = ports();
    const { c, markFinal } = ctx("instagram", P);
    expect(await instagramAdapter(p)(c)).toEqual({ status: "published", externalId: "m-1", externalUrl: "https://www.instagram.com/p/x/" });
    expect(markFinal).toHaveBeenCalledTimes(1);
    expect(p.instagram.publish).toHaveBeenCalledWith(expect.objectContaining({ actorId: ADMIN, igUserId: "ig-1", caption: "글 #여행", imageUrls: ["https://store.example.com/sign/hub/a.jpg?t=1", "https://store.example.com/sign/hub/b.jpg?t=1"] }));
  });
  it("막힘·모름·거절", async () => {
    expect(await instagramAdapter(ports({ instagram: { open: async () => false } }))(ctx("instagram", P).c)).toMatchObject({ errorCode: "SWITCH_OFF" });
    expect(await instagramAdapter(ports({ instagram: { account: async () => null } }))(ctx("instagram", P).c)).toMatchObject({ errorCode: "NO_ACCOUNT" });
    const noImg = ctx("instagram", { caption: "x", images: [] });
    expect(await instagramAdapter(ports())(noImg.c)).toMatchObject({ errorCode: "IMAGE_URL" });
    expect(noImg.markFinal).not.toHaveBeenCalled();
    expect(await instagramAdapter(ports({ instagram: { publish: async () => { throw new Unknown(); } } }))(ctx("instagram", P).c)).toMatchObject({ status: "unknown", errorCode: "INSTAGRAM_UNKNOWN" });
    expect(await instagramAdapter(ports({ instagram: { publish: async () => { throw new Error("400"); } } }))(ctx("instagram", P).c)).toMatchObject({ status: "failed", errorCode: "INSTAGRAM_FAILED" });
  });
  it("보완 가: 남은 시간이 컨테이너+마지막 요청보다 짧으면 표시 없이 NO_TIME", async () => {
    const ONE = { caption: "글", images: [{ path: "hub/a.jpg" }] };
    const p = ports({}, 160_000, 300_000); // 140초 남음 < 150초
    const { c, markFinal } = ctx("instagram", ONE);
    expect(await instagramAdapter(p)(c)).toMatchObject({ status: "failed", errorCode: "NO_TIME" });
    expect(markFinal).not.toHaveBeenCalled();
    expect(p.instagram.publish).not.toHaveBeenCalled();
    expect(await instagramAdapter(ports({}, 150_000, 300_000))(ctx("instagram", ONE).c)).toMatchObject({ status: "published" }); // 딱 150초면 보냄
  });
  it("R2 관찰 2: 카드뉴스는 장마다 8초 더(2장 166초, 10장 230초), 모자라면 표시 없이 NO_TIME", async () => {
    // 2장: 150 + 2×8 = 166초
    const short2 = ports({}, 300_000 - 165_000, 300_000);
    const r2 = ctx("instagram", P);
    expect(await instagramAdapter(short2)(r2.c)).toMatchObject({ status: "failed", errorCode: "NO_TIME" });
    expect(r2.markFinal).not.toHaveBeenCalled();
    expect(await instagramAdapter(ports({}, 300_000 - 166_000, 300_000))(ctx("instagram", P).c)).toMatchObject({ status: "published" });
    // 10장: 150 + 10×8 = 230초 → 예약 묶음 예산 240초 안(묶음 첫 줄이면 시작)
    const TEN = { caption: "글", images: Array.from({ length: 10 }, (_, i) => ({ path: `hub/${i}.jpg` })) };
    expect(await instagramAdapter(ports({}, 300_000 - 229_000, 300_000))(ctx("instagram", TEN).c)).toMatchObject({ errorCode: "NO_TIME" });
    const ok10 = ports({}, 0, 240_000);
    expect(await instagramAdapter(ok10)(ctx("instagram", TEN).c)).toMatchObject({ status: "published" });
    expect((ok10.instagram.publish as ReturnType<typeof vi.fn>).mock.calls[0]![0].imageUrls).toHaveLength(10);
  });
  it("보완 라: 표시 뒤 키트가 스위치 꺼짐으로 멈추면 거절 대신 SWITCH_OFF_AFTER_MARK(보내지 않음 확인)", async () => {
    const r = await instagramAdapter(ports({ instagram: { publish: async () => { throw new SwitchOff("off"); } } }))(ctx("instagram", P).c);
    expect(r).toMatchObject({ status: "failed", errorCode: "SWITCH_OFF_AFTER_MARK" });
    expect((r as { errorMessage: string }).errorMessage).toContain("스위치");
  });
});

describe("네이버 블로그", () => {
  const P = { title: "제목", content_html: "<p>본문</p>", tags: [] };
  it("키트 글 만들기(인계 전) → 표시(키트 글 번호) → 인계 → 사람 발행 대기", async () => {
    const p = ports();
    const order: string[] = [];
    (p.naver.createPost as ReturnType<typeof vi.fn>).mockImplementation(async () => { order.push("create"); return "123"; });
    (p.naver.handoff as ReturnType<typeof vi.fn>).mockImplementation(async () => { order.push("handoff"); return true; });
    const { c, markFinal, noteKitRef } = ctx("naver_blog", P);
    markFinal.mockImplementation(async () => { order.push("mark"); return true; });
    noteKitRef.mockImplementation(async () => { order.push("note"); return true; });
    expect(await naverAdapter(p)(c)).toEqual({ status: "needs_human", kitRef: "123" });
    expect(order).toEqual(["create", "note", "mark", "handoff"]);
    expect(noteKitRef).toHaveBeenCalledWith("123");
    expect(p.naver.findPost).not.toHaveBeenCalled(); // 적어 둔 번호가 없으면 찾지 않음
    expect(markFinal).toHaveBeenCalledWith("123");
    expect(p.naver.createPost).toHaveBeenCalledWith({ userId: ADMIN, title: "제목", contentHtml: "<p>본문</p>", excerpt: "소개" });
  });
  it("스위치 꺼짐·만들기 실패는 표시 없이, 표시 거절이면 인계 안 함, 인계 실패는 실패(키트 글 번호 남김)", async () => {
    const off = ctx("naver_blog", P);
    expect(await naverAdapter(ports({ naver: { open: async () => false } }))(off.c)).toMatchObject({ errorCode: "SWITCH_OFF" });
    const bad = ctx("naver_blog", P);
    expect(await naverAdapter(ports({ naver: { createPost: async () => { throw new Error("db"); } } }))(bad.c)).toMatchObject({ errorCode: "KIT_CREATE_FAILED" });
    expect(off.markFinal).not.toHaveBeenCalled();
    expect(bad.markFinal).not.toHaveBeenCalled();
    const p = ports();
    expect(await naverAdapter(p)(ctx("naver_blog", P, ADMIN, false).c)).toMatchObject({ errorCode: "LEASE_LOST", kitRef: "123" });
    expect(p.naver.handoff).not.toHaveBeenCalled();
    expect(await naverAdapter(ports({ naver: { handoff: async () => false } }))(ctx("naver_blog", P).c)).toMatchObject({ status: "failed", errorCode: "HANDOFF_FAILED", kitRef: "123" });
  });
  it("보완 다: 다시 실행 때 적어 둔 키트 글을 다시 씀(사본 안 만듦)", async () => {
    // 인계 전 글: 만들지 않고 표시(같은 번호) → 인계
    const ready = ports({ naver: { findPost: vi.fn(async () => "ready" as const) } });
    const r1 = ctx("naver_blog", P, ADMIN, true, "77");
    expect(await naverAdapter(ready)(r1.c)).toEqual({ status: "needs_human", kitRef: "77" });
    expect(ready.naver.createPost).not.toHaveBeenCalled();
    expect(r1.noteKitRef).not.toHaveBeenCalled();
    expect(r1.markFinal).toHaveBeenCalledWith("77");
    expect(ready.naver.handoff).toHaveBeenCalledWith({ userId: ADMIN, postId: "77" });
    expect(ready.naver.updateUnhanded).toHaveBeenCalledWith({ userId: ADMIN, postId: "77", title: "제목", contentHtml: "<p>본문</p>", excerpt: "소개" });
    // 이미 넘겼거나 입력 중·끝난 글: 다시 넘기지 않고 사람 발행 대기
    const entered = ports({ naver: { findPost: vi.fn(async () => "entered" as const) } });
    const r2 = ctx("naver_blog", P, ADMIN, true, "77");
    expect(await naverAdapter(entered)(r2.c)).toEqual({ status: "needs_human", kitRef: "77" });
    expect(entered.naver.createPost).not.toHaveBeenCalled();
    expect(entered.naver.handoff).not.toHaveBeenCalled();
    expect(r2.markFinal).toHaveBeenCalledWith("77");
    // 적어 둔 글이 지워졌으면 새로 만들고 새 번호를 적음
    const gone = ports({ naver: { findPost: vi.fn(async () => "missing" as const) } });
    const r3 = ctx("naver_blog", P, ADMIN, true, "77");
    expect(await naverAdapter(gone)(r3.c)).toEqual({ status: "needs_human", kitRef: "123" });
    expect(r3.noteKitRef).toHaveBeenCalledWith("123");
  });
  it("R2 중간 1 재현: 실패 → 미리보기 고침 → 다시 발행 → 인계된 내용 = 고친 내용(표시·인계 전에 덮어씀)", async () => {
    // 키트 표 흉내: 1회차에 옛 제목으로 만든 인계 전 글 k1
    const kit = new Map<string, { title: string; content: string; excerpt: string; handedOff: boolean }>([["k1", { title: "옛 제목", content: "<p>옛 본문</p>", excerpt: "소개", handedOff: false }]]);
    const order: string[] = [];
    const p = ports({
      naver: {
        findPost: vi.fn(async (i: { postId: string }) => { const r = kit.get(i.postId); return !r ? "missing" as const : r.handedOff ? "entered" as const : "ready" as const; }),
        updateUnhanded: vi.fn(async (i: { postId: string; title: string; contentHtml: string; excerpt: string }) => {
          order.push("update");
          const r = kit.get(i.postId);
          if (!r || r.handedOff) return false;
          Object.assign(r, { title: i.title, content: i.contentHtml, excerpt: i.excerpt });
          return true;
        }),
        handoff: vi.fn(async (i: { postId: string }) => { order.push("handoff"); kit.get(i.postId)!.handedOff = true; return true; }),
      },
    });
    const fixed = { title: "고친 제목", content_html: "<p>고친 본문</p>", tags: [] };
    const r = ctx("naver_blog", fixed, ADMIN, true, "k1");
    r.markFinal.mockImplementation(async () => { order.push("mark"); return true; });
    expect(await naverAdapter(p)(r.c)).toEqual({ status: "needs_human", kitRef: "k1" });
    expect(order).toEqual(["update", "mark", "handoff"]);
    expect(kit.get("k1")).toMatchObject({ title: "고친 제목", content: "<p>고친 본문</p>", handedOff: true });
    expect(p.naver.createPost).not.toHaveBeenCalled();
  });
  it("R2 중간 1: 덮어쓰기 실패(그사이 넘어감·오류)면 표시·인계 없이 KIT_UPDATE_FAILED(번호 남김)", async () => {
    for (const upd of [async () => false, async () => { throw new Error("db"); }]) {
      const p = ports({ naver: { findPost: vi.fn(async () => "ready" as const), updateUnhanded: vi.fn(upd) } });
      const r = ctx("naver_blog", P, ADMIN, true, "77");
      expect(await naverAdapter(p)(r.c)).toMatchObject({ status: "failed", errorCode: "KIT_UPDATE_FAILED", kitRef: "77" });
      expect(r.markFinal).not.toHaveBeenCalled();
      expect(p.naver.handoff).not.toHaveBeenCalled();
    }
  });
  it("R2 중간 1: 이미 넘긴 글 — 내용이 같으면 안내 없음, 다르거나 확인 실패면 '예전 내용' 안내, 덮어쓰기·인계는 안 함", async () => {
    const same = ports({ naver: { findPost: vi.fn(async () => "entered" as const) } });
    expect(await naverAdapter(same)(ctx("naver_blog", P, ADMIN, true, "77").c)).toEqual({ status: "needs_human", kitRef: "77" });
    expect(same.naver.sameContent).toHaveBeenCalledWith({ userId: ADMIN, postId: "77", title: "제목", contentHtml: "<p>본문</p>" });
    expect(same.naver.updateUnhanded).not.toHaveBeenCalled();
    for (const sc of [async () => false, async () => { throw new Error("db"); }]) {
      const p = ports({ naver: { findPost: vi.fn(async () => "entered" as const), sameContent: vi.fn(sc) } });
      const r = await naverAdapter(p)(ctx("naver_blog", P, ADMIN, true, "77").c);
      expect(r).toMatchObject({ status: "needs_human", kitRef: "77", noticeCode: "NAVER_OLD_CONTENT" });
      expect((r as { noticeMessage: string }).noticeMessage).toContain("예전 내용");
      expect(p.naver.handoff).not.toHaveBeenCalled();
      expect(p.naver.updateUnhanded).not.toHaveBeenCalled();
    }
  });
  it("보완 다: 번호를 적지 못하면 방금 만든 인계 전 글을 지우고 표시 안 함, 찾기 실패도 표시 안 함", async () => {
    const p = ports();
    const r = ctx("naver_blog", P, ADMIN, true, null, false);
    expect(await naverAdapter(p)(r.c)).toMatchObject({ status: "failed", errorCode: "LEASE_LOST" });
    expect(p.naver.deleteUnhanded).toHaveBeenCalledWith({ userId: ADMIN, postId: "123" });
    expect(r.markFinal).not.toHaveBeenCalled();
    expect(p.naver.handoff).not.toHaveBeenCalled();
    const q = ports({ naver: { findPost: async () => { throw new Error("db"); } } });
    const r2 = ctx("naver_blog", P, ADMIN, true, "77");
    expect(await naverAdapter(q)(r2.c)).toMatchObject({ status: "failed", errorCode: "KIT_LOOKUP_FAILED" });
    expect(r2.markFinal).not.toHaveBeenCalled();
    expect(q.naver.createPost).not.toHaveBeenCalled();
  });
});

describe("예약 실행 비밀", () => {
  it("정확히 Bearer 비밀일 때만, 비밀이 비었거나 짧으면 항상 거절", () => {
    const s = "s".repeat(32);
    expect(isCronAuthorized(`Bearer ${s}`, s)).toBe(true);
    for (const h of [null, "", s, `bearer ${s}`, `Bearer ${s} `, `Bearer ${s.slice(1)}x`]) expect(isCronAuthorized(h, s)).toBe(false);
    expect(isCronAuthorized("Bearer ", "")).toBe(false);
    expect(isCronAuthorized("Bearer short", "short")).toBe(false);
    expect(isCronAuthorized("Bearer x", undefined)).toBe(false);
  });
  it("결과 요약은 개수만", () => {
    expect(summarizeRun([{ kind: "done", status: "published" }, { kind: "done", status: "unknown" }, { kind: "lease_lost" }, { kind: "idle" }])).toEqual({ processed: 2, published: 1, needsHuman: 0, failed: 0, unknown: 1, leaseLost: 1, error: false });
  });
});
