/**
 * HOME-08 홈 연결(F3) 시험: page.tsx가 B2 getTrainingPublicSource()의 승인 7개 필드(r2)만 카드로 바꾸고, null·예외·잘못된 응답이면 구역을 숨긴다.
 * 서버 읽기 세 개를 모두 가짜로 바꾼다(실제 DB·네트워크 없음). 합성 값만 쓴다.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const training = vi.fn();
vi.mock("@/server/public-feed/training-source", () => ({ getTrainingPublicSource: () => training() }));
vi.mock("@/server/public-feed", () => ({ getPublicChannelFeeds: async () => ({ status: "not_configured" }) }));
vi.mock("@/server/public-feed/latest-stories", () => ({
  getLatestStories: async () => ({ items: [], blog: { kind: "not_configured" }, blogProfileUrl: null, stories: "error", hasPublishedStories: false }),
}));
const { default: HomePage } = await import("@/app/page");

const KST_TODAY = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
const approved = {
  approvedAt: KST_TODAY,
  trainingStartDate: "2026-12-01",
  totalMeters: 12_480_000,
  today: null,
  updatedOn: KST_TODAY,
  stale: false,
  source: "admin_manual",
};
const home = async () => renderToStaticMarkup(await HomePage());
const text = (h: string) => h.replace(/<[^>]+>/g, "").replace(/\u00a0/g, " ");
afterEach(() => training.mockReset());

describe("홈 훈련 카드 연결", () => {
  it("승인본이 있으면 구역과 카드를 그린다: 출처 '관리자 입력 기록', 무기록은 '확인 중'", async () => {
    training.mockResolvedValue(approved);
    const h = await home();
    expect(h).toContain('id="home-training-card-title"');
    expect(text(h)).toContain("관리자 입력 기록 · ");
    expect(text(h)).toContain("오늘확인 중");
    expect(text(h)).not.toContain("관리자 입력 기록 기준");
  });

  it("null(승인본 없음·공개 중단·연결 없음), 예외, 예전 출처, r1 모양·늦음 값 누락이면 구역이 없고 다른 구역은 그대로", async () => {
    const r1 = { ...approved, updatedOn: undefined, stale: undefined, updatedAt: new Date(Date.now() - 60_000).toISOString() };
    const cases = [
      async () => null, async () => { throw new Error("x"); }, async () => ({ ...approved, source: "self_record" }),
      async () => r1, async () => ({ ...approved, stale: undefined }),
    ];
    for (const impl of cases) {
      training.mockImplementation(impl);
      const h = await home();
      expect(h).not.toContain('id="home-training-card-title"');
      expect(h).toContain("<h1"); // 첫 화면은 그대로
    }
  });
});
