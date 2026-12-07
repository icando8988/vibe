"use client";

import Link from "next/link";
import { useState } from "react";
import styles from "./KeepInLibrary.module.css";

/**
 * 상태는 "어느 그림 주소에 대한 것인지"와 함께 기억한다(R2, Tester 보완 2026-12-07).
 * 키트가 순서 번호를 key로 써서 그림을 지우거나 바꾸면 같은 부품에 다른 url이 들어오는데,
 * 그때 다른 그림의 「보관됨」·오류가 옮겨 가지 않고, 늦게 끝난 보관 요청도 원래 그림에만 붙는다.
 */
export type KeepState = { busyFor: string | null; doneFor: string[]; error: { url: string; text: string } | null };
export const KEEP_START: KeepState = { busyFor: null, doneFor: [], error: null };
export function keepView(url: string, s: KeepState): { mode: "idle" | "busy" | "done"; error: string | null } {
  const mode = s.doneFor.includes(url) ? "done" : s.busyFor === url ? "busy" : "idle";
  return { mode, error: mode === "idle" && s.error?.url === url ? s.error.text : null };
}
export const keepStart = (s: KeepState, url: string): KeepState => ({ ...s, busyFor: url, error: null });
export const keepDone = (s: KeepState, url: string): KeepState => ({
  ...s,
  busyFor: s.busyFor === url ? null : s.busyFor,
  doneFor: s.doneFor.includes(url) ? s.doneFor : [...s.doneFor, url],
});
export const keepFail = (s: KeepState, url: string, text: string): KeepState => ({ ...s, busyFor: s.busyFor === url ? null : s.busyFor, error: { url, text } });

/**
 * 키트 그림 옆 「📚 자료실에 보관」(묶음 D, 주인님 결정 2026-12-07).
 * 누르면 서버가 그 그림을 내 자료실(비공개)에 복사한다. 키트 그림은 30일 정리로 사라질 수 있지만 자료실 것은 남는다.
 * 우리 키트 보관함의 jpg·png·webp만 보이고(영상·바깥 주소는 단추 없음), 판정은 서버가 다시 한다.
 */
export function KeepInLibrary({ url, dark = false }: { url: string; dark?: boolean }) {
  const [s, setS] = useState<KeepState>(KEEP_START);
  if (!/\/storage\/v1\/object\/public\/[a-z-]+\/.+\.(jpe?g|png|webp)(\?.*)?$/i.test(url)) return null;
  const view = keepView(url, s);

  const keep = async () => {
    const target = url; // 누른 그림 주소(끝날 때 url이 바뀌어 있어도 이 그림에만 붙인다)
    setS((p) => keepStart(p, target));
    try {
      const r = await fetch("/api/library/keep", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: target }) });
      const body = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) {
        setS((p) => keepFail(p, target, body.error ?? "자료실에 보관하지 못했습니다."));
        return;
      }
      setS((p) => keepDone(p, target));
    } catch {
      setS((p) => keepFail(p, target, "자료실에 보관하지 못했습니다."));
    }
  };

  return (
    <div className={dark ? `${styles.wrap} ${styles.dark}` : styles.wrap}>
      {view.mode === "done" ? (
        <p className={styles.done} role="status">
          ✓ 자료실에 보관됨 <Link href="/admin/library">보기</Link>
        </p>
      ) : (
        <button type="button" className={styles.btn} onClick={keep} disabled={view.mode === "busy"}>
          {view.mode === "busy" ? "보관 중…" : "📚 자료실에 보관"}
        </button>
      )}
      {view.error ? <p className={styles.error} role="alert">{view.error}</p> : null}
    </div>
  );
}
