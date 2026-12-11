"use client";
// 원고별 화면 선택값 기억(카테고리·발행 방식·예약 시각·이미지 수) — 저장 뒤 화면이 다시 그려져도 초기화되지 않게.
// 이 브라우저 탭에만(sessionStorage), 읽기·쓰기가 막혀도 화면은 기본값으로 정상 동작.
import { useEffect, useState } from "react";

export function usePersisted<T>(key: string, initial: T) {
  const initialJson = JSON.stringify(initial);
  const [value, setValue] = useState<T>(initial);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const fallback = JSON.parse(initialJson) as T;
    queueMicrotask(() => {
      if (!active) return;
      let saved = fallback;
      try {
        const raw = window.sessionStorage.getItem(key);
        if (raw !== null) saved = JSON.parse(raw) as T;
      } catch { /* 저장소 막힘 — 기본값 사용 */ }
      setValue(saved);
      setHydratedKey(key);
    });
    return () => { active = false; };
  }, [key, initialJson]);
  useEffect(() => {
    if (hydratedKey !== key) return;
    try { window.sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* 무시 */ }
  }, [key, value, hydratedKey]);
  return [value, setValue] as const;
}
