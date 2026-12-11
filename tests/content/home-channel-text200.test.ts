import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// FRONT-HOME-IG-TEXT200(12-11): 700px 이하 홈 채널 상자의 가로 여백이 글자 크기(em)를 따라 커져
// 320 폭·글자 200%에서 빈 상자 글 칸이 108px로 줄고 "게시물|이", "없습니|다"가 끊겼다.
// 가로 여백에 보통 크기 px 상한을 두어 보통 크기는 그대로, 큰 글자에서만 여백이 더 늘지 않게 한다.
const css = readFileSync(resolve(process.cwd(), "src/styles/design.css"), "utf8");
// 규칙 줄이 어느 @media 묶음 안에 있는지(바로 앞 @media가 그 묶음이고, 사이에 줄 첫머리 묶음 닫힘이 없음)
const mediaOf = (rule: string) => {
  const i = css.indexOf(rule);
  expect(i, rule).toBeGreaterThan(-1);
  const m = css.lastIndexOf("@media", i);
  expect(css.slice(m, i)).not.toContain("\n}");
  return { at: i, media: css.slice(m, css.indexOf("{", m)).trim() };
};
const CH = ".ds-channel { padding: 1.15rem; padding-inline: min(1.15rem, 21px); }";
const EMPTY = ".ds-channel-empty { padding-inline: min(1.1rem, 20px); }";

describe("홈 채널 상자 글자 200% 가로 여백 상한", () => {
  it("700px 이하에서 채널 상자와 빈 상자의 가로 여백에 px 상한이 있다", () => {
    expect(mediaOf(CH).media).toBe("@media (max-width: 700px)");
    expect(mediaOf(EMPTY).media).toBe("@media (max-width: 700px)");
  });

  it("상한은 보통 크기(기본 18px) 여백보다 작지 않아 보통 화면은 그대로다", () => {
    const root = 18;
    expect(21).toBeGreaterThanOrEqual(1.15 * root);
    expect(20).toBeGreaterThanOrEqual(1.1 * root);
  });

  it("화면 배율 확대용 300px 이하 규칙이 더 뒤에 있어 그 폭의 여백(.3rem)은 그대로 이긴다", () => {
    const n1 = mediaOf(".ds-channel { padding: .8rem .3rem; }"), n2 = mediaOf(".ds-channel-empty { padding: .7rem .3rem; }");
    expect(n1.media).toBe("@media (max-width: 300px)");
    expect(n2.media).toBe("@media (max-width: 300px)");
    expect(n1.at).toBeGreaterThan(mediaOf(CH).at);
    expect(n2.at).toBeGreaterThan(mediaOf(EMPTY).at);
  });
});
