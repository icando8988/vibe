"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { renameLibraryItemAction, trashLibraryItemAction } from "@/app/admin/library/actions";
import { LIBRARY_ERROR_TEXT, LIBRARY_TITLE_MAX } from "@/server/library/core";

/**
 * 자료실 목록 한 줄에서 바로 「이름 바꾸기」·「삭제」(주인님 지시 2026-12-07).
 * - 이름: 확장자는 바꿀 수 없다(뒤에 따로 보여 줌). 내려받을 때 파일 이름도 새 이름 + 원래 확장자.
 * - 삭제: 휴지통으로만 옮긴다(30일 안에 되살리기 가능). 한 번 더 눌러 확인한다(휴지통 단추와 같은 방식, 브라우저 확인 창 없음).
 *   영구 삭제는 지금처럼 휴지통 안에서만.
 */
export function LibraryItemActions({ id, title, ext }: { id: string; title: string; ext: string }) {
  const ids = useId();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<"idle" | "rename" | "confirmTrash">("idle");
  const [name, setName] = useState(title);
  const [error, setError] = useState<string | null>(null);

  const rename = () =>
    start(async () => {
      setError(null);
      const res = await renameLibraryItemAction({ id, title: name });
      if (!res.ok) {
        setError(LIBRARY_ERROR_TEXT[res.code]);
        return;
      }
      setName(res.item.title);
      setMode("idle");
      router.refresh();
    });

  const trash = () =>
    start(async () => {
      setError(null);
      const res = await trashLibraryItemAction({ id });
      if (!res.ok) {
        setError(LIBRARY_ERROR_TEXT[res.code]);
        return;
      }
      router.refresh();
    });

  if (mode === "rename") {
    return (
      <form className="ds-lib-item-actions ds-lib-rename" onSubmit={(e) => { e.preventDefault(); rename(); }}>
        <label className="ds-visually-hidden" htmlFor={`${ids}-name`}>{title} 새 이름</label>
        <span className="ds-lib-rename-field">
          <input id={`${ids}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={LIBRARY_TITLE_MAX} required disabled={pending} autoFocus />
          <span className="ds-lib-rename-ext" aria-label={`확장자 ${ext}, 바꿀 수 없음`}>.{ext}</span>
        </span>
        <button className="ds-button ds-button--primary" type="submit" disabled={pending || !name.trim()}>저장</button>
        <button className="ds-button ds-button--secondary" type="button" disabled={pending} onClick={() => { setName(title); setMode("idle"); setError(null); }}>취소</button>
        {error ? <p className="ds-lib-error" role="alert">{error}</p> : null}
      </form>
    );
  }

  return (
    <div className="ds-lib-item-actions">
      <button className="ds-button ds-button--secondary" type="button" disabled={pending} onClick={() => setMode("rename")} aria-label={`${title} 이름 바꾸기`}>
        이름 바꾸기
      </button>
      {mode === "confirmTrash" ? (
        <>
          <button className="ds-button ds-button--danger" type="button" disabled={pending} onClick={trash} aria-label={`${title} 휴지통으로 옮기기 확인`}>
            정말 삭제(휴지통)
          </button>
          <button className="ds-button ds-button--secondary" type="button" disabled={pending} onClick={() => setMode("idle")}>그만두기</button>
        </>
      ) : (
        <button className="ds-button ds-button--danger" type="button" disabled={pending} onClick={() => setMode("confirmTrash")} aria-label={`${title} 삭제`}>
          삭제
        </button>
      )}
      {error ? <p className="ds-lib-error" role="alert">{error}</p> : null}
    </div>
  );
}
