import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 블로그 매뉴얼 'AI 모델 및 이미지 엔진 비교' 표 — 640px 미만에서 줄마다 카드로 쌓기
 * (2026-12-06 주인님 '순서대로 진행해', IT12master msg_b0d4ed3ba09a A안).
 * 표 마크업·내용·순서 그대로, CSS로만 쌓고, 칸 앞 머리글은 data-label을 낭독에서 뺀 ::before로 보인다.
 */
const page = readFileSync("src/app/admin/automation/blog/guide/page.tsx", "utf8");
const css = readFileSync("src/app/admin/automation/blog/globals.css", "utf8");
const LABELS = ["구분", "엔진 명칭", "핵심 강점 및 스타일", "추천 블로그 분야", "필요 API 키"];

const tableBlock = () => {
  const a = page.indexOf('<div className="guide-engine-table overflow-x-auto');
  const b = page.indexOf("</table>", a);
  expect(a).toBeGreaterThan(0);
  expect(b).toBeGreaterThan(a);
  return page.slice(a, b);
};

describe("블로그 매뉴얼 비교 표 좁은 화면 쌓기", () => {
  it("표 상자에 이름표, 원래 가로 밀기 클래스는 그대로", () => {
    expect(page).toContain('<div className="guide-engine-table overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs">');
  });
  it("표 마크업 유지: 머리글 5칸, 본문 칸 20개 모두 data-label이 머리글과 같은 순서", () => {
    const block = tableBlock();
    for (const l of LABELS) expect(block).toContain(`<th className="p-4">${l}</th>`);
    const labels = [...block.matchAll(/<td data-label="([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toHaveLength(20);
    labels.forEach((l, i) => expect(l).toBe(LABELS[i % 5]));
    expect(block.split("<td ").length - 1).toBe(20);
  });
  it("640px 미만에서만 쌓고, 머리글 줄은 화면에서만 숨기며, 칸 앞 머리글은 낭독에서 뺀다", () => {
    const a = css.indexOf("@media (width < 40rem) {");
    expect(a).toBeGreaterThan(0);
    const body = css.slice(a, css.indexOf("@media (40rem <= width < 64rem)", a));
    expect(body).toContain(".kit-blog .guide-engine-table :is(table, tbody, tr, td) {");
    expect(body).toContain("display: block;");
    expect(body).toContain("clip-path: inset(50%);");
    expect(body).not.toContain("display: none");
    expect(body).toContain('content: attr(data-label) / "";');
    expect(body).toContain("td[data-label]:not(:first-child)::before");
  });
  it("640~1023px는 칸 여백만 0.75rem(640에서 2px 잘림 막기)", () => {
    const a = css.indexOf("@media (40rem <= width < 64rem) {");
    expect(a).toBeGreaterThan(0);
    expect(css.slice(a, css.indexOf("}\n}", a))).toContain("padding: 0.75rem;");
  });
});
