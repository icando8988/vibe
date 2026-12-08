import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * 게시 뒤 주소 조회만 실패 → 게시 성공·주소 빈 값(CC-BACKEND-01 2026-12-05, Tester 참고 msg_9795037b9ef4).
 * 예전: media_publish 성공 뒤 permalink 조회가 실패하면 전체 실패로 보고 → 다시 올리면 중복. Meta 실호출 없음(가짜 fetch).
 */
vi.mock("server-only", () => ({}));
vi.mock("@/server/kit-instagram/lib/instagram/publishSwitch", () => ({ assertInstagramPublishOpen: async () => undefined }));

const base = { actorId: "u1", graphBase: "https://graph.facebook.com/v21.0", accessToken: "T", igUserId: "1784", caption: "c" };
const ok = (body: unknown) => ({ status: 200, body });

function mockFetch(responses: Array<{ status: number; body: unknown } | "network">) {
  const calls: string[] = [];
  const queue = [...responses];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    calls.push(String(input));
    const next = queue.shift();
    if (!next) throw new Error("예상 밖 호출");
    if (next === "network") throw new TypeError("fetch failed");
    return new Response(JSON.stringify(next.body), { status: next.status });
  });
  return calls;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("1. 게시 함수", () => {
  it.each([
    ["Meta 오류(190)", { status: 400, body: { error: { message: "Error validating access token", code: 190 } } }],
    ["Meta 오류(100)", { status: 400, body: { error: { message: "Unsupported get request", code: 100 } } }],
    ["네트워크 오류", "network" as const],
    ["주소 칸 없음", ok({ id: "M1" })],
  ])("피드 1장: 게시 뒤 주소 조회 %s → 성공, 주소 빈 값, 게시는 한 번", async (_, last) => {
    const { publishInstagramPost } = await import("@/server/kit-instagram/lib/instagram/publish");
    const calls = mockFetch([ok({ id: "C1" }), ok({ status_code: "FINISHED" }), ok({ id: "M1" }), last]);
    expect(await publishInstagramPost({ ...base, imageUrl: "https://x/a.jpg" })).toEqual({ mediaId: "M1", permalink: "" });
    expect(calls.filter((c) => c.includes("media_publish"))).toHaveLength(1);
    expect(calls).toHaveLength(4);
  });
  it("카드뉴스 여러 장: 게시 뒤 주소 조회 실패 → 성공, 주소 빈 값", async () => {
    const { publishInstagramCarousel } = await import("@/server/kit-instagram/lib/instagram/publish");
    const calls = mockFetch([
      ok({ id: "I1" }), ok({ status_code: "FINISHED" }),
      ok({ id: "I2" }), ok({ status_code: "FINISHED" }),
      ok({ id: "P1" }), ok({ status_code: "FINISHED" }),
      ok({ id: "M9" }),
      { status: 400, body: { error: { message: "x", code: 190 } } },
    ]);
    expect(await publishInstagramCarousel({ ...base, imageUrls: ["https://x/1.jpg", "https://x/2.jpg"] })).toEqual({ mediaId: "M9", permalink: "" });
    expect(calls.filter((c) => c.includes("media_publish"))).toHaveLength(1);
  });
  it("주소를 받으면 예전과 같이 돌려준다", async () => {
    const { publishInstagramPost } = await import("@/server/kit-instagram/lib/instagram/publish");
    mockFetch([ok({ id: "C1" }), ok({ status_code: "FINISHED" }), ok({ id: "M1" }), ok({ permalink: "https://www.instagram.com/p/abc/" })]);
    expect(await publishInstagramPost({ ...base, imageUrl: "https://x/a.jpg" })).toEqual({ mediaId: "M1", permalink: "https://www.instagram.com/p/abc/" });
  });
  it("게시(media_publish) 자체가 실패하면 예전처럼 실패(주소 단계까지 가지 않음)", async () => {
    const { publishInstagramPost } = await import("@/server/kit-instagram/lib/instagram/publish");
    const calls = mockFetch([ok({ id: "C1" }), ok({ status_code: "FINISHED" }), { status: 500, body: { error: { message: "Timeout", code: 2 } } }]);
    // R2(BE-INSTA-PUBLISH-SAFETY): Meta 500 "Timeout"은 게시됐을 수 있어 결과 모름 오류로 바뀜(실패·주소 단계 안 감은 같음)
    await expect(publishInstagramPost({ ...base, imageUrl: "https://x/a.jpg" })).rejects.toMatchObject({ name: "InstagramPublishOutcomeUnknownError" });
    expect(calls).toHaveLength(3);
  });
});

describe("2. 받는 쪽", () => {
  const posts = readFileSync("src/server/kit-instagram/lib/cardnews/instagram/posts.ts", "utf8");
  const route = readFileSync("src/app/api/automation/instagram/cardnews/instagram/publish/route.ts", "utf8");
  const core = readFileSync("src/server/kit-instagram/lib/posts/publish-core.ts", "utf8");
  it("안내 문구: 게시됨·다시 올리지 말 것·앱에서 확인", () => {
    // 상수 하나를 보려고 posts.ts를 import하면 DB·게시 모듈까지 끌려와 전체 실행 때 5초를 넘긴다 → 소스 글자에서 읽는다
    const m = posts.match(/^export const NO_PERMALINK_NOTE = "([^"]+)";$/m);
    expect(m).not.toBeNull();
    const NO_PERMALINK_NOTE = m![1]!;
    expect(NO_PERMALINK_NOTE).toContain("게시됐지만 글 주소를 확인하지 못했습니다");
    expect(NO_PERMALINK_NOTE).toContain("다시 올리지 말고");
  });
  it("카드뉴스 예약 실행: 빈 주소면 null + 안내", () => {
    expect(posts).toContain("permalink: out.permalink || null, ig_username: out.username, error_message: out.permalink ? null : NO_PERMALINK_NOTE");
  });
  it("카드뉴스 즉시 게시: 빈 주소면 안내, 이미 올라감 안내가 먼저, 응답에 permalinkMissing", () => {
    expect(route).toContain("error_message: alreadyPosted ? ALREADY_POSTED_NOTE : out.permalink ? null : NO_PERMALINK_NOTE");
    expect(route).toContain("permalinkMissing: !out.permalink");
  });
  it("게시글 게시(publish-core): 빈 주소는 null로 저장, 상태는 게시됨", () => {
    expect(core).toContain("ig_permalink: permalink || null");
    expect(core).toContain('status: "published" as const');
  });
});

describe("3. 화면 문구(쉬운 말)", () => {
  it("카드뉴스 즉시 게시 완료: permalinkMissing이면 '다시 올리지 말고 앱에서 확인'", () => {
    const src = readFileSync("src/components/kit-instagram/cardnews/studio/InstagramPublishPanel.tsx", "utf8");
    expect(src).toContain("data.permalinkMissing ? `@${data.username} 계정에 게시했습니다. 글 주소만 확인하지 못했으니 다시 올리지 말고 인스타그램 앱에서 확인해 주세요.`");
    expect(src).toContain('p.status === "published" && p.error_message');
  });
  it("카드뉴스 게시 기록(CardnewsPostsSection): 게시됨 안내 칸도 보인다", () => {
    const src = readFileSync("src/components/kit-instagram/cardnews/CardnewsPostsSection.tsx", "utf8");
    expect(src).toContain('{p.status === "published" && p.error_message && <span className="w-full text-slate-400">ℹ️ {p.error_message}</span>}');
  });
  it("키트 게시글 상세: 게시됨인데 주소 없으면 '게시되었습니다' + 앱에서 확인", () => {
    const src = readFileSync("src/app/admin/automation/instagram/posts/[id]/page.tsx", "utf8");
    expect(src).toContain('post.status === "published" && !post.ig_permalink');
    expect(src).toContain("글 주소만 확인하지 못했습니다. 다시 올리지 말고 인스타그램 앱에서 확인해 주세요.");
  });
});
