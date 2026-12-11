/**
 * HOME-03 도전 수치 · HOME-05 도전자 소개 공개(묶음 A, Front task_ff75fdbc2575 → 분리 task_3fe0d30a0811).
 * 근거: 주인님 2026-12-02 "공개해"(Design msg_4adf50ab78ed 전달). 가입 진입점은 개인정보 안내 확정 전까지 묶음 B로 분리했다(Master G1 결정).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { ProjectHome } = await import("@/components/project-home");
const { default: AboutPage } = await import("@/app/about/page");
const T = await import("@/lib/content/training-public");

const home = renderToStaticMarkup(createElement(ProjectHome, {}));
const metrics = home.match(/<section class="ds-section ds-container" aria-labelledby="metrics-title">[\s\S]*?<\/dl><\/section><\/div><\/section>/)?.[0] ?? "";

describe("HOME-03 홈 도전 수치", () => {
  it("첫 화면 바로 뒤(훈련 기록 값이 없을 때), 채널 영역보다 앞", () => {
    expect(metrics).not.toBe("");
    const heroEnd = home.indexOf("</section>", home.indexOf('class="ds-hero ds-hero--photo"'));
    expect(home.slice(heroEnd, home.indexOf('aria-labelledby="metrics-title"'))).toBe('</section><section class="ds-section ds-container" ');
    expect(home.indexOf('aria-labelledby="metrics-title"')).toBeLessThan(home.indexOf('id="channels"'));
  });

  it("훈련 기록 값이 있어도 도전 수치가 첫 화면 바로 아래, 카드는 출항 전 묶음 안(12-11)", () => {
    const card = { dplus: 1, startDateLabel: "2026년 12월 1일", dailyGoalLabel: "38.5km", pace: null, totalNumberLabel: "38.5", totalScopeLabel: null, goalLabel: "38,500km", percentLabel: "0.1%", barRatio: 0.001, today: { kind: "rest" }, updatedDateText: "2026. 12. 1.", updatedDateIso: "2026-12-01", stale: false, sourceLabel: "본인 기록" } as const;
    const h = renderToStaticMarkup(createElement(ProjectHome, { training: { card } }));
    const heroEnd = h.indexOf("</section>", h.indexOf('class="ds-hero ds-hero--photo"'));
    expect(h.slice(heroEnd, h.indexOf('aria-labelledby="metrics-title"'))).toBe('</section><section class="ds-section ds-container" ');
    const cardAt = h.indexOf('id="home-training-card-title"');
    expect(cardAt).toBeGreaterThan(h.indexOf('id="metrics-training"'));
    expect(cardAt).toBeLessThan(h.indexOf('id="metrics-journey"'));
  });

  it("제목·묶음·값·꼬리표·설명이 시안 그대로이고 두 거리를 다른 묶음에 둔다", () => {
    expect(metrics).toContain('<p class="ds-eyebrow">숫자로 보는 도전</p><h2 id="metrics-title">출항 전에는 훈련으로, 출항 뒤에는 길 위에서</h2>');
    const training = metrics.match(/ds-metric-group--training[\s\S]*?<\/section>/)?.[0] ?? "";
    const journey = metrics.match(/ds-metric-group--journey[\s\S]*?<\/section>/)?.[0] ?? "";
    expect(training).toContain('<h3 id="metrics-training">출항 전\u00a0· 천 일 훈련</h3>');
    expect(training).toContain('<div class="ds-metric"><dt>훈련 목표 거리</dt><dd class="ds-metric-dd"><span class="ds-metric-value">38,500<small aria-hidden="true">km</small><span class="ds-visually-hidden">킬로미터</span></span><span class="ds-metric-kind ds-metric-kind--goal"><span class="ds-visually-hidden">, </span>목표</span></dd><dd class="ds-metric-note">하루 38.5km × 1,000일</dd></div>');
    expect(training).not.toContain("31,929");
    expect(journey).toContain('<h3 id="metrics-journey">출항 뒤\u00a0· 세계일주</h3>');
    expect(journey).toContain('31,929<small aria-hidden="true">km</small><span class="ds-visually-hidden">킬로미터</span></span><span class="ds-metric-kind ds-metric-kind--plan"><span class="ds-visually-hidden">, </span>계획</span></dd><dd class="ds-metric-note">자전거 구간 계획 합계</dd>');
    expect(journey).toContain('<dt>나눠 달릴 구간</dt><dd class="ds-metric-dd"><span class="ds-metric-value">13<small aria-hidden="true">개</small><span class="ds-visually-hidden">개</span></span><span class="ds-metric-kind ds-metric-kind--plan">');
    expect(journey).toContain('<dt>예상 기간</dt><dd class="ds-metric-dd"><span class="ds-metric-value"><small class="ds-metric-pre">약</small>400<small aria-hidden="true">일</small><span class="ds-visually-hidden">일</span></span><span class="ds-metric-kind ds-metric-kind--estimate"><span class="ds-visually-hidden">, </span>추정</span>');
    expect(journey).not.toContain("38,500");
    // 출처 안내 줄은 주인님 지시로 삭제(2026-12-11, Codex-master msg_231567f178c0)
    expect(metrics).not.toContain("ds-metrics-src");
    for (const gone of ["도전자 제공 계획", "공개 승인", "실적을 따로"]) expect(metrics).not.toContain(gone);
    expect(home).not.toContain("40,075");
  });

  it("숫자는 이름 붙은 상수에서 나오고, 하루 목표 × 일수 = 훈련 목표", () => {
    expect(T.TRAINING_DAILY_METERS * T.TRAINING_DAYS).toBe(T.TRAINING_GOAL_METERS);
    expect(T.TRAINING_GOAL_METERS).toBe(38_500_000);
    expect(T.JOURNEY_PLAN_KM).toBe(31_929);
    expect(T.JOURNEY_SEGMENTS).toBe(13);
    const src = readFileSync(join(process.cwd(), "src/components/project-home.tsx"), "utf8");
    for (const literal of ["38,500", "31,929", "38_500", "31_929"]) expect(src).not.toContain(literal);
    expect(src).not.toContain(String.fromCharCode(0xa0)); // 보이지 않는 줄 안 바뀜 공백은 \u00a0 표기로만
  });

  it("스타일: 수치 규칙이 있고 꼬리표 클래스 이름이 마크업과 같다", () => {
    const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");
    for (const sel of [".ds-metrics {", ".ds-metric-dd {", ".ds-metric-kind--goal", ".ds-metric-kind--plan", ".ds-metric-kind--estimate"]) expect(css).toContain(sel);
    expect(css).not.toContain(".ds-metrics-src");
    expect(css).not.toContain(".ds-metric-kind--est {");
  });
});

describe("홈 하단 정리(주인님 지시 2026-12-11, Codex-master msg_23c754ed754b)", () => {
  it("홈에 도전 소개 구역(텐트 사진·01~03·도전 소개 보기)과 책 준비 구역이 없다", () => {
    for (const gone of ['aria-labelledby="process-title"', "이런 이야기를 나누려 합니다.", "home-prep-tent", "ds-steps", "도전을 시작하는 이유", "현재 도전 소개 보기",
      'aria-labelledby="home-books-title"', "책으로 만나는 여정도 준비합니다.", "책 준비 상태 보기", "ds-closing"]) expect(home, gone).not.toContain(gone);
    // 풍경 사진 띠는 그대로, 그 뒤가 바로 main 끝
    expect(home).toMatch(/<figure class="ds-photo-band">[\s\S]*?<\/figure><\/main>/);
  });
  it("도전 이야기(/about)에는 출발 계획 바로 아래에 그대로 한 번만, 자기 페이지 링크는 없다", () => {
    const about = renderToStaticMarkup(createElement(AboutPage));
    const at = about.indexOf('<section class="ds-about-topics" aria-labelledby="process-title">');
    expect(at).toBeGreaterThan(about.indexOf("계획 수치는 기록 인증의 근거가 아닙니다.</p>"));
    expect(about.indexOf("<h2>출발 계획</h2>")).toBeLessThan(at);
    expect(about.slice(at)).toMatch(/^<section class="ds-about-topics"[\s\S]*?<\/ol><\/section><\/div><\/main>$/);
    expect(about.split('id="process-title"')).toHaveLength(2);
    expect(about).toContain('<p class="ds-eyebrow">준비 중인 콘텐츠 주제</p><h2 id="process-title">이런 이야기를 나누려 합니다.</h2>');
    expect(about).toContain('alt="숲속 풀밭에 세운 빨간 1인용 텐트와 그 옆에 세워 둔 자전거"');
    expect(about.match(/<li><span class="ds-step-number" aria-hidden="true">0[123]<\/span><h3>/g)).toHaveLength(3);
    for (const t of ["도전을 시작하는 이유", "출발 전 준비와 여정 계획", "기록을 책으로 나누는 이유"]) expect(about).toContain(`<h3>${t}</h3>`);
    expect(about).not.toContain("현재 도전 소개 보기");
    expect(about).not.toContain('href="/about"');
  });
  it("/about·/books 페이지와 상단 메뉴 링크는 그대로", () => {
    for (const f of ["src/app/about/page.tsx", "src/app/books/page.tsx"]) expect(existsSync(join(process.cwd(), f)), f).toBe(true);
    const header = readFileSync(join(process.cwd(), "src/components/site-header.tsx"), "utf8");
    for (const href of ["href: '/about'", "href: '/books'"]) expect(header).toContain(href);
  });
});

describe("HOME-05 도전 이야기 화면", () => {
  it("묶음 A는 가입 진입점을 건드리지 않는다(머리글·꼬리말 소스 무변경은 diff 파일 목록으로 확인)", () => {
    expect(home).not.toContain("/login?mode=signup");
  });
  const about = renderToStaticMarkup(createElement(AboutPage));
  it("승인된 소개(닉네임·인용·소개)를 보이고 준비 중 안내는 내린다", () => {
    expect(about).toContain('<section class="ds-profile" aria-labelledby="profile-heading">');
    expect(about).toContain('<p class="ds-profile-name">원더풀</p>');
    expect(about).toContain("내 인생의 선택은 내가 하며 산다");
    expect(about).not.toContain("소개 자료를 준비 중입니다");
  });
  it("미확인 이력·사진은 없고, 출발 계획은 202X 자리 표시 그대로(2029 날짜 없음)", () => {
    expect(about).not.toContain("달려온 길");
    expect(about).not.toContain("ds-profile-photo");
    expect(about).toContain('<span class="ds-date-tbd">202X년 xx월 xx일</span>');
    expect(about).not.toContain("2029");
    expect(about.indexOf("profile-heading")).toBeLessThan(about.indexOf("출발 계획"));
  });
});
