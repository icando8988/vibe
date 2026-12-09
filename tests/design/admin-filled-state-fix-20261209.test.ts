import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * DESIGN-ADMIN-FILLED-STATE-FIX(12-09, Claude-master 배정): 예시 행을 채운 "찬 상태" 점검에서 나온 사이트 관리자 넘침.
 * 1. 자료실 칸 이름 줄: 760 이하에서 4칸 격자 고정이라 글자·확대 200%에서 이름이 겹침 → 줄넘김 배치(flex-wrap)로 바꾸고 칸마다 이름 폭보다 좁아지지 않게(min-width: max-content).
 *    폭이 넉넉하면 네 칸 같은 폭(360 이상 보통 크기 그대로), 320에서는 "레퍼런스" 칸만 이름 폭만큼 넓어짐. 글자를 아무 데서나 끊는 overflow-wrap은 "레퍼런|스"로 끊겨서 쓰지 않음.
 *    파일 카드: 2열 고정이라 카드가 115px까지 줄어 제목이 잘림 → 카드가 7em보다 좁아지면 1열(보통 크기는 2열 그대로).
 * 2. 자료실 상세 정보표: 이름 열이 max-content라 값 열이 0에 가까워짐 → 이름 열은 최대 절반.
 * 3·4. 개발 문서 고르기 칸: label이 내용 폭이라 긴 역할 이름이 칸 밖으로 → label이 줄 폭을 넘지 않게.
 * 6. 개발 문서 숫자 카드: 최소 9.5rem 고정 → 화면이 더 좁으면 화면 폭까지.
 * nowrap은 새로 넣지 않는다. 보통 크기 360~1440 전후 화면 그림은 고친 자리(개발 문서 목록 "역할" 칸이 360·390에서 화면 안으로 들어옴) 말고 같다.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const css = read("src/styles/design.css");
const mod = read("src/components/dev-docs/dev-docs.module.css");

describe("사이트 관리자 찬 상태 넘침", () => {
  it("자료실 칸 이름 줄은 좁으면 줄을 나눔", () => {
    expect(css).toContain("  .ds-lib-tabs { flex-wrap: wrap; width: 100%; }");
    expect(css).toContain("  .ds-main .ds-lib-tabs a { flex: 1 1 0; min-width: max-content; flex-direction: column;");
    expect(css).not.toContain("grid-template-columns: repeat(4, minmax(0, 1fr))");
    expect(css).not.toMatch(/\.ds-lib-tabs a \{[^}]*overflow-wrap: anywhere/);
  });

  it("자료실 카드는 좁으면 1열", () => {
    expect(css).toContain(".ds-lib-grid { grid-template-columns: repeat(auto-fill, minmax(min(100%, max(7em, calc(50% - .35rem))), 1fr)); gap: .7rem; }");
  });

  it("자료실 상세 정보표 이름 열은 최대 절반", () => {
    expect(css).toContain(".ds-main .ds-lib-facts { display: grid; grid-template-columns: fit-content(50%) minmax(0, 1fr);");
    expect(css).toContain(".ds-main .ds-lib-facts dt { color: var(--ds-muted); font-weight: 600; word-break: keep-all; }");
  });

  it("개발 문서 숫자 카드와 고르기 칸", () => {
    expect(mod).toContain("grid-template-columns: repeat(auto-fill, minmax(min(100%, 9.5rem), 1fr));");
    expect(mod).toContain(".filters label { display: grid; grid-template-columns: minmax(0, 1fr); gap: .2rem; min-width: 0; max-width: 100%;");
  });
});
