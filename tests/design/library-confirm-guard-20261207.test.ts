import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIRM_ARM_MS, useConfirmArm } from "@/components/library/confirm-guard";

/** 자료실 삭제 확인 보호(Design 12-07 R4, Tester 관찰): 같은 자리 두 번 누름 방지·그만두기 뒤 초점 되돌리기. */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("확인 단추 0.6초 보호", () => {
  afterEach(() => vi.useRealTimers());
  it("arm() 뒤 0.6초 안에는 ready() 거짓, 0.6초부터 참", () => {
    let g: ReturnType<typeof useConfirmArm> | null = null;
    function Probe() {
      g = useConfirmArm();
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    g!.arm();
    expect(CONFIRM_ARM_MS).toBe(600);
    expect(g!.ready()).toBe(false);
    vi.setSystemTime(10_599);
    expect(g!.ready()).toBe(false);
    vi.setSystemTime(10_600);
    expect(g!.ready()).toBe(true);
  });
});

describe("단추 연결", () => {
  const act = src("src/components/library/item-actions.tsx");
  const trash = src("src/components/library/trash-actions.tsx");
  it("카드: 삭제가 arm, 정말 삭제는 ready일 때만, 그만두기·취소·저장 뒤 초점을 원래 단추로", () => {
    expect(act).toContain('onClick={() => { guard.arm(); setMode("confirmTrash"); }}');
    expect(act).toContain("onClick={() => { if (guard.ready()) trash(); }}");
    expect(act).toContain('onClick={() => { back.current = "trash"; setMode("idle"); }}>그만두기</button>');
    expect(act).toContain('(back.current === "trash" ? trashRef : renameRef).current?.focus();');
    expect(act).toContain('<button key="trash" ref={trashRef}');
    expect(act).toContain('<button key="rename" ref={renameRef}');
  });
  it("휴지통: 목록 작은 단추·상세 큰 단추 둘 다 영구 삭제 확인은 ready일 때만", () => {
    expect(trash.split('onClick={() => { if (guard.ready()) run("purge"); }}')).toHaveLength(3);
    expect(trash.split("onClick={() => { guard.arm(); setConfirm(true); }}")).toHaveLength(3);
    expect(trash).not.toContain('onClick={() => run("purge")}');
  });
});
