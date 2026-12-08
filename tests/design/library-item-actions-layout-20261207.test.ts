import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 자료실 목록 줄 단추(Design 12-07 R3, 주인님 캡처 지시): 작은 글자 단추 「이름수정 | 삭제」 한 줄. 보이는 글은 작게, 누르는 칸은 44px. */
describe("자료실 카드 단추 배치", () => {
  const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");
  const act = readFileSync(join(process.cwd(), "src/components/library/item-actions.tsx"), "utf8");
  const trash = readFileSync(join(process.cwd(), "src/components/library/trash-actions.tsx"), "utf8");
  const items = readFileSync(join(process.cwd(), "src/components/library/library-items.tsx"), "utf8");
  it("글자 단추: 작은 글(.78rem)·누르는 칸 44px·낱말 단위 줄바꿈, 카드가 기준 크기(container)", () => {
    expect(css).toContain(".ds-lib-card { container-type: inline-size; }");
    expect(css).toMatch(/\.ds-lib-act \{[^}]*min-height: 44px;[^}]*font-size: \.78rem;[^}]*word-break: keep-all; overflow-wrap: normal;/);
    expect(css).not.toContain(".ds-lib-card .ds-lib-item-actions:not(.ds-lib-rename) { display: grid; grid-template-columns: minmax(0, 1fr); }");
  });
  it("「이름수정 | 삭제」, 막대는 낭독에서 빼고, 확인 단계로 바뀌면 「정말 삭제」에 초점", () => {
    expect(act).toContain("이름수정");
    expect(act).toContain('<span className="ds-lib-sep" aria-hidden="true">|</span>');
    expect(act).toMatch(/key="confirm".*autoFocus>/);
  });
  it("좁은 카드에서는 위아래로 쌓고 막대 숨김(확인 단계 230px·휴지통 확인 200px·휴지통 평소 170px 이하)", () => {
    expect(css).toContain("@container (max-width: 230px) {\n  .ds-lib-card .ds-lib-item-actions.ds-lib-acts:has(.ds-lib-act--confirm) { flex-direction: column; align-items: flex-start; }");
    expect(css).toContain("@container (max-width: 200px) {\n  .ds-lib-card .ds-lib-trash-actions.ds-lib-acts:has(.ds-lib-act--confirm) { flex-direction: column;");
    expect(css).toContain("@container (max-width: 170px) {\n  .ds-lib-card .ds-lib-trash-actions.ds-lib-acts { flex-direction: column;");
  });
  it("표는 단추 줄이 꺾이지 않게 칸 폭을 내용만큼, 오류 글은 칸을 넓히지 않음", () => {
    expect(css).toContain(".ds-lib-table .ds-lib-acts { display: grid; grid-template-columns: repeat(3, max-content); justify-content: start; }");
    expect(css).toContain(".ds-lib-table .ds-lib-acts .ds-lib-error { grid-column: 1 / -1; contain: inline-size; }");
  });
  it("휴지통 목록(카드·표)만 작은 단추, 상세 화면은 큰 단추 그대로", () => {
    expect(items.match(/<TrashActions id=\{item\.id\} title=\{item\.title\} compact \/>/g)).toHaveLength(2);
    expect(trash).toContain("compact = false");
    expect(trash).toContain('<div className="ds-lib-trash-actions">');
  });
});
