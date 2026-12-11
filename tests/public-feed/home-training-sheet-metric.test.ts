/**
 * 홈 누적 훈련 거리 칸(Codex-master msg_aa2e7a9bd490·msg_8d2ff96c122d·msg_b6e5a351750f, AGY DESIGN-HOME-TRAINING-SHEET-METRIC-20261211,
 * 백엔드 계약 BE-TRAINING-SHEET-DISTANCE r1) — 합성 값으로 화면 판정만 본다(시트 조회 없음).
 * 1 값이 있으면 '출항 전 · 천 일 훈련' 목록에 목표 다음 '실적' 칸 · 2 소수 최대 둘째 자리 · 3 0도 같은 출처 글로 그림
 * 4 null·모양이 다른 값은 칸 없음(예전 홈과 같은 HTML) · 5 훈련 카드·Strava·여정 묶음은 그대로 · 6 page 연결 · 7 CSS 두 칸 규칙
 */
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeMetrics, ProjectHome, sheetKmOf } from "@/components/project-home";
import type { TrainingSheetDistance } from "@/lib/content/training-sheet-distance";

const metrics = (trainingSheet?: unknown) => renderToStaticMarkup(HomeMetrics({ trainingSheet: trainingSheet as TrainingSheetDistance | null })); // 훅 없는 서버 부품이라 바로 부른다
const trainingList = (html: string) => {
  const start = html.indexOf('ds-metric-group--training');
  const from = html.indexOf('<dl class="ds-metric-list">', start);
  return html.slice(from, html.indexOf("</dl>", from) + 5);
};

describe("홈 누적 훈련 거리 칸", () => {
  it("값이 있으면 목표 칸 다음에 실적 칸 하나(시트 4942.27km = 4,942,270m)", () => {
    const dl = trainingList(metrics({ totalMeters: 4942270 }));
    expect(dl.match(/class="ds-metric"/g)).toHaveLength(2);
    expect(dl.indexOf("훈련 목표 거리")).toBeLessThan(dl.indexOf("누적 훈련 거리"));
    expect(dl).toContain('<dt>누적 훈련 거리</dt>');
    expect(dl).toContain('4,942.27<small aria-hidden="true">km</small><span class="ds-visually-hidden">킬로미터</span>');
    expect(dl).toContain('class="ds-metric-kind ds-metric-kind--actual"><span class="ds-visually-hidden">, </span>실적</span>');
    expect(dl).toContain('<dd class="ds-metric-note">구글 시트 누적 기록</dd>');
    expect(dl).not.toMatch(/D\+\d|일차|%/); // 일차·진행률은 이 후보에 넣지 않음
  });

  it("소수는 최대 둘째 자리, 끝 0은 줄인다", () => {
    for (const [m, text] of [[4942000, "4,942"], [1500, "1.5"], [38500000, "38,500"], [12340, "12.34"], [1, "0"]] as const) {
      expect(trainingList(metrics({ totalMeters: m })), String(m)).toContain(`>${text}<small aria-hidden="true">km</small>`);
    }
  });

  it("0은 0km로 그리고 출처 글도 같다", () => {
    const dl = trainingList(metrics({ totalMeters: 0 }));
    expect(dl.match(/class="ds-metric"/g)).toHaveLength(2);
    expect(dl).toContain('>0<small aria-hidden="true">km</small>');
    expect(dl).toContain('<dd class="ds-metric-note">구글 시트 누적 기록</dd>');
    expect(dl).not.toContain("시작 전");
  });

  it("null·없음·모양이 다른 값은 칸을 그리지 않고 예전 HTML과 같다", () => {
    const before = metrics(undefined);
    expect(trainingList(before).match(/class="ds-metric"/g)).toHaveLength(1);
    expect(before).not.toContain("누적 훈련 거리");
    for (const bad of [null, {}, { totalMeters: -1 }, { totalMeters: 1.5 }, { totalMeters: Number.NaN }, { totalMeters: Infinity }, { totalMeters: "4942270" }, { totalMeters: 2 ** 53 }]) {
      expect(metrics(bad), JSON.stringify(bad)).toBe(before);
    }
    expect(sheetKmOf(null)).toBeNull();
    expect(sheetKmOf({ totalMeters: 0 })).toBe(0);
  });

  it("누적 칸이 있어도 여정 묶음·Strava·훈련 카드 자리는 그대로", () => {
    const strip = (h: string) => h.replace(trainingList(h), "");
    expect(strip(metrics({ totalMeters: 4942270 }))).toBe(strip(metrics(null)));
    const home = (s: TrainingSheetDistance | null) => renderToStaticMarkup(createElement(ProjectHome, { trainingSheet: s }));
    expect(home(null)).toBe(renderToStaticMarkup(createElement(ProjectHome, {})));
    expect(home({ totalMeters: 4942270 })).toContain("4,942.27");
  });

  it("page는 시트 값을 다른 구역처럼 감싸 읽어 그대로 넘긴다", () => {
    const page = readFileSync("src/app/page.tsx", "utf8");
    expect(page).toContain('import { getTrainingSheetDistance } from "@/server/public-feed/training-sheet-source";');
    expect(page).toMatch(/async function loadTrainingSheetDistance\(\)[\s\S]*?try \{\s*return await getTrainingSheetDistance\(\);\s*\} catch \{\s*return null;/);
    expect(page).toContain("loadTrainingSheetDistance()]);");
    expect(page).toContain("trainingSheet={trainingSheet}");
  });

  it("CSS: 칸이 둘일 때만 두 칸, 520px 이하 한 칸, 실적 꼬리표 색과 고대비", () => {
    const css = readFileSync("src/styles/design.css", "utf8");
    const two = ".ds-metric-group--training .ds-metric-list:has(> .ds-metric:nth-child(2))";
    expect(css).toContain(`${two} { grid-template-columns: repeat(auto-fit, minmax(max(9.5em, calc((100% - 1.1rem) / 2)), 1fr)); gap: 1rem 1.1rem; }`);
    expect(css).toContain(`@media (max-width: 520px) { ${two} { grid-template-columns: minmax(0, 1fr); } }`);
    expect(css).toContain(".ds-metric-kind--actual { color: #9a3412; background: #fff3e6; border-color: #c2410c; }");
    expect(css).toMatch(/@media \(forced-colors: active\) \{ \.ds-metric-kind--actual \{/);
  });
});
