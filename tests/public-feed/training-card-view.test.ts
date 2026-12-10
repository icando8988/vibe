/**
 * HOME-08 훈련 기록 카드·홈 구역 화면 시험(VIBE-HOME08-UI-REBASE).
 * 합성 예시만 쓴다(실제 Strava·회원·본인 기록 아님). 데이터 계산(training-public.ts)은 이번 범위가 아니라서
 * 카드가 받는 화면용 값(TrainingCardView)을 직접 적는다. 구역 제목도 시험용 문구이며 승인 문구가 아니다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { TrainingCard } = await import("@/components/training-card");
type TrainingCardView = import("@/components/training-card").TrainingCardView;
const { HOME_TRAINING_TITLE, HomeTrainingInGroup, ProjectHome } = await import("@/components/project-home");

const base: TrainingCardView = {
  dplus: 46,
  startDateLabel: "2026년 12월 1일",
  dailyGoalLabel: "38.5km",
  pace: { kind: "diff", amountLabel: "10,709.0km", word: "더 달림" },
  totalNumberLabel: "12,480.0",
  totalScopeLabel: null,
  goalLabel: "38,500km",
  percentLabel: "32.4%",
  barRatio: 0.3241,
  today: { kind: "distance", label: "38.5km" },
  updatedDateText: "2027. 1. 15.",
  updatedDateIso: "2027-01-15",
  stale: false,
  sourceLabel: "본인 기록",
};
const TBD: Partial<TrainingCardView> = { dplus: null, startDateLabel: "202X년 xx월 xx일", pace: null, totalNumberLabel: "1,240.0", totalScopeLabel: "연동 후 누적", percentLabel: "3.2%", barRatio: 0.0322 };
const card = (over: Partial<TrainingCardView> = {}) => renderToStaticMarkup(createElement(TrainingCard, { card: { ...base, ...over } }));
const bar = (h: string) => {
  const k = '<div class="ds-train-bar" aria-hidden="true">';
  const i = h.indexOf(k) + k.length;
  return h.slice(i, h.indexOf("</div>", i));
};

describe("HOME-08 훈련 카드 화면", () => {
  it("정상: 구조·읽는 순서·'훈련 시작' 날짜·날짜만", () => {
    const h = card();
    // 바깥 홈 구역이 이름 있는 section이라 카드 뼈대는 div(구역 겹침 없음)
    expect(h.startsWith('<div class="ds-train"><div class="ds-train-head"><h3 id="training-card-title">훈련 기록</h3>')).toBe(true);
    expect(h).not.toContain("<section");
    expect(h).toContain('<span class="ds-train-dplus"><span aria-hidden="true">D+46</span><span class="ds-visually-hidden">훈련 46일째</span></span>');
    // 출항 예정일과 구분(Master 결정): "훈련 시작"
    expect(h).toContain('<p class="ds-train-start">2026년 12월 1일 훈련 시작</p>');
    expect(h).not.toContain("출항");
    expect(h).toContain('<span class="ds-train-num">12,480.0<span class="ds-train-unit">km</span></span><span class="ds-train-goal">목표 38,500km</span>');
    // 계획 대비: 숫자+단위만 묶고 말은 줄바꿈 가능. 현재 CSS에 .ds-nowrap이 없어 인라인 스타일
    expect(h).toContain('<dt>계획 대비</dt><dd><span style="white-space:nowrap">10,709.0km</span> 더 달림</dd>');
    expect(h).not.toContain("ds-nowrap");
    expect(bar(h)).toBe('<span style="width:32.4%;min-width:4px"></span>');
    expect(h).toContain("<dt>오늘</dt><dd>38.5km</dd>");
    expect(h).toContain("<dt>하루 목표</dt><dd>38.5km</dd>");
    expect(h).toContain('달성률 32.4%\u00a0· 본인 기록\u00a0· <time dateTime="2027-01-15">2027. 1. 15.</time> 기준\u00a0· 하루 목표는 쉬는 날도 포함합니다');
    expect(h).not.toContain("ds-train-stale");
    expect(h).not.toContain("연동 후 누적");
    expect(h).not.toMatch(/T\d\d:|\d\d:\d\d/); // 시각 비노출
    expect(h).not.toMatch(/<a |<button/); // Tab 초점 없음
    expect(h.indexOf("ds-train-start")).toBeLessThan(h.indexOf("ds-train-total"));
  });

  it("상태는 글로 구분: 쉬는 날·확인 중·시작일 미정(D+·계획 대비 없음, 연동 후 누적)", () => {
    expect(card({ today: { kind: "rest" } })).toContain("<dt>오늘</dt><dd>쉬는 날</dd>");
    expect(card({ today: { kind: "unconfirmed" } })).toContain('<dt>오늘</dt><dd class="is-quiet">확인 중</dd>');
    const tbd = card(TBD);
    expect(tbd).not.toContain("ds-train-dplus");
    expect(tbd).toContain('<p class="ds-train-start">202X년 xx월 xx일 훈련 시작</p>');
    expect(tbd).toContain('<span class="ds-train-goal">연동 후 누적\u00a0· 목표 38,500km</span>');
    expect(tbd).not.toContain("계획 대비");
    expect(tbd).toContain('<dl class="ds-train-grid"><div><dt>오늘</dt><dd>38.5km</dd></div><div><dt>하루 목표</dt><dd>38.5km</dd></div></dl>');
  });

  it("갱신 지연: 안내가 큰 수치 위, 끝줄 달성률 유지", () => {
    const h = card({ stale: true, today: { kind: "unconfirmed" } });
    expect(h).toContain('<p class="ds-train-stale">기록 갱신이 늦어지고 있습니다. 아래 수치는 <time dateTime="2027-01-15">2027. 1. 15.</time> 기준입니다.</p>');
    expect(h.indexOf("ds-train-stale")).toBeLessThan(h.indexOf("ds-train-total"));
    expect(h).toContain('<dd class="is-quiet">확인 중</dd>');
    expect(h).toContain("달성률 32.4%");
  });

  it("진행 막대: 0보다 크면 최소 4px, 0은 최소 폭 없음, 범위 밖·숫자 아님은 0~1로 맞춤", () => {
    expect(bar(card({ barRatio: 0.001 }))).toBe('<span style="width:0.1%;min-width:4px"></span>');
    expect(bar(card({ barRatio: 0.0000311 }))).toBe('<span style="width:0.0%;min-width:4px"></span>');
    expect(bar(card({ barRatio: 0 }))).toBe('<span style="width:0.0%"></span>');
    expect(bar(card({ barRatio: 1.5 }))).toBe('<span style="width:100.0%;min-width:4px"></span>');
    expect(bar(card({ barRatio: -0.2 }))).toBe('<span style="width:0.0%"></span>');
    expect(bar(card({ barRatio: Number.NaN }))).toBe('<span style="width:0.0%"></span>');
    expect(bar(card(TBD))).toBe('<span style="width:3.2%;min-width:4px"></span>');
  });

  it("다섯 자리 거리: 계획과 같음은 묶음 없이, 덜 달림은 숫자+단위 묶음", () => {
    const same = card({ dplus: 1000, totalNumberLabel: "38,500.0", pace: { kind: "same" } });
    expect(same).toContain('<span aria-hidden="true">D+1,000</span><span class="ds-visually-hidden">훈련 1,000일째</span>');
    expect(same).toContain('<span class="ds-train-num">38,500.0<span class="ds-train-unit">km</span></span>');
    expect(same).toContain("<dt>계획 대비</dt><dd>계획과 같음</dd>");
    expect(same).not.toContain("white-space:nowrap");
    expect(card({ pace: { kind: "diff", amountLabel: "38,500.0km", word: "덜 달림" } })).toContain('<dd><span style="white-space:nowrap">38,500.0km</span> 덜 달림</dd>');
  });

  it("카드 없음(null)이면 아무것도 그리지 않는다", () => {
    expect(renderToStaticMarkup(createElement(TrainingCard, { card: null }))).toBe("");
  });
});

describe("HOME-08 홈 훈련 기록 카드(출항 전 묶음 안, 12-11)", () => {
  const section = (c: TrainingCardView | null) => renderToStaticMarkup(createElement(HomeTrainingInGroup, { card: c }));

  it("제목은 주인님 12-02 승인 1안 그대로(마침표 포함)", () => {
    expect(HOME_TRAINING_TITLE).toBe("작심천일, 하루 38.5km씩 쌓아 갑니다.");
  });

  it("카드가 있으면 승인 문구 한 줄(제목 아님) 다음 카드 h4, 따로 있던 구역과 h2는 없다", () => {
    const h = section(base);
    expect(h.startsWith('<div class="ds-metric-train"><p class="ds-metric-train-lead">작심천일, 하루 38.5km씩 쌓아 갑니다.</p><div class="ds-train">')).toBe(true);
    expect(h).not.toMatch(/<h[23][ >]|<section/);
    expect(h).toContain('<h4 id="home-training-card-title">훈련 기록</h4>');
    expect(h.endsWith("</div></div>")).toBe(true);
    // 다른 곳(기본)은 h3 그대로
    expect(renderToStaticMarkup(createElement(TrainingCard, { card: base }))).toContain('<h3 id="training-card-title">훈련 기록</h3>');
  });

  it("카드 null이면 문구와 카드를 그리지 않는다", () => {
    expect(section(null)).toBe("");
  });

  it("홈: 값을 넘기지 않으면 카드가 없고, 넘기면 출항 전 묶음 안 목표 수치 바로 뒤에 한 번만 놓인다", () => {
    const none = renderToStaticMarkup(createElement(ProjectHome, {}));
    expect(none).not.toContain("home-training");
    expect(none).not.toContain("ds-train");
    for (const t of [null, { card: null }]) {
      expect(renderToStaticMarkup(createElement(ProjectHome, { training: t }))).not.toContain("ds-train");
    }
    const h = renderToStaticMarkup(createElement(ProjectHome, { training: { card: base } }));
    expect(h).not.toContain("home-training-title");
    expect(h.split("ds-metric-train-lead")).toHaveLength(2);
    expect(h.split('class="ds-train"')).toHaveLength(2);
    const group = h.match(/<section class="ds-metric-group ds-metric-group--training"[\s\S]*?<\/section>/)?.[0] ?? "";
    const sec = renderToStaticMarkup(createElement(HomeTrainingInGroup, { card: base }));
    expect(group).toContain("</dl>" + sec + "</section>");
    // 카드 밖 홈 문구는 그대로(값 없는 홈과 카드만 다름)
    expect(h.replace(sec, "")).toBe(none);
  });

  it("홈 소스: 카드는 도전 수치 구역 안(최신 이야기 앞), 제목 기본 문구 없음, page는 B2 공개 읽기 결과만 카드로 넘김(F3)", () => {
    const home = readFileSync(join(process.cwd(), "src/components/project-home.tsx"), "utf8");
    expect(home).not.toContain("<HomeTraining ");
    expect(home.indexOf("<HomeMetrics trainingCard=")).toBeGreaterThan(0);
    expect(home.indexOf("<HomeMetrics trainingCard=")).toBeLessThan(home.indexOf("<LatestStories "));
    expect(home).not.toMatch(/title\s*=\s*['"]/); // 함수 매개변수 기본 문구 없음
    expect(home).toContain("training = null");
    const page = readFileSync(join(process.cwd(), "src/app/page.tsx"), "utf8");
    // F3(HOME-08 관리자 직접 입력, 주인님 Q1~Q11 승인): 승인 6개 필드 → trainingCardView → HomeTraining. 다른 경로·서비스 키 없음
    expect(page).toContain('from "@/server/public-feed/training-source"');
    expect(page).toContain("trainingCardView(await getTrainingPublicSource(), new Date())");
    const code = page.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ""); // 설명 주석(기존 "service_role 키는 서버에 남고")은 빼고 코드만
    expect(code).not.toMatch(/service_role|createClient|training_public_snapshot|admin_manual|@supabase/);
  });

  it("카드 소스: 데이터·서버 파일을 가져오지 않고, 보이지 않는 줄 안 바뀜 공백 글자가 없다", () => {
    const src = readFileSync(join(process.cwd(), "src/components/training-card.tsx"), "utf8");
    expect(src).not.toMatch(/^import /m);
    for (const f of ["src/components/training-card.tsx", "src/components/project-home.tsx"]) {
      expect(readFileSync(join(process.cwd(), f), "utf8")).not.toContain(String.fromCharCode(0xa0));
    }
  });
});
