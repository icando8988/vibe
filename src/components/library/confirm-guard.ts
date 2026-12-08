"use client";

import { useRef } from "react";

/** 확인 단추가 나타난 직후 이 시간 동안은 누름을 받지 않는다(빠른 두 번 누름·Enter 반복이 바로 실행되지 않게). */
export const CONFIRM_ARM_MS = 400;

/**
 * 「삭제 → 정말 삭제」처럼 같은 자리에서 두 번 눌러 확인하는 단추용(Design 12-07 R4, Tester 관찰).
 * 첫 단추에서 arm()을 부르고, 확인 단추에서는 ready()가 참일 때만 실행한다.
 */
export function useConfirmArm(ms = CONFIRM_ARM_MS) {
  const at = useRef(0);
  return {
    arm: () => {
      at.current = Date.now();
    },
    ready: () => Date.now() - at.current >= ms,
  };
}
