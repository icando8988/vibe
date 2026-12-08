import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 휴지통 확인 단계 초점(DESIGN-LIBRARY-TRASH-CONFIRM-FOCUS, Claude-test 관찰 12-08): 카드 「정말 삭제」와 같게. */
const trash = readFileSync(join(process.cwd(), "src/components/library/trash-actions.tsx"), "utf8");
const count = (s: string) => trash.split(s).length - 1;

describe("휴지통 확인 단계 초점", () => {
  it("목록·상세 두 곳 모두 「정말 영구 삭제」가 나타나면 초점을 받음(key로 새 단추 + autoFocus)", () => {
    expect(count('key="confirm"')).toBe(2);
    expect(count('aria-label={`${title} 영구 삭제 확인`} autoFocus>')).toBe(2);
  });

  it("두 곳 모두 그만두기가 있고, 누르면 「영구 삭제」 단추로 초점을 되돌림", () => {
    expect(count('key="cancel"')).toBe(2);
    expect(count("onClick={cancel}")).toBe(2);
    expect(trash).toContain("const cancel = () => { back.current = true; setConfirm(false); };");
    expect(trash).toContain("purgeRef.current?.focus();");
    expect(count('key="purge" ref={purgeRef}')).toBe(2);
  });

  it("확인 단계에서는 되살리기를 잠시 숨김(카드의 이름수정 숨김과 같게), 0.6초 막기는 그대로", () => {
    expect(count('key="restore"')).toBe(2);
    expect(count('onClick={() => { if (guard.ready()) run("purge"); }}')).toBe(2);
    const compact = trash.slice(trash.indexOf("if (compact)"), trash.indexOf("return (\n    <div className=\"ds-lib-trash-actions\">"));
    const confirmPart = compact.slice(compact.indexOf("{confirm ? ("), compact.indexOf(") : ("));
    expect(confirmPart).not.toContain("되살리기");
  });
});
