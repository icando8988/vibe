"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { purgeLibraryItemAction, restoreLibraryItemAction } from "@/app/admin/library/actions";
import { LIBRARY_ERROR_TEXT } from "@/server/library/core";

/**
 * 휴지통 자료의 「되살리기」·「영구 삭제」. 영구 삭제는 한 번 더 눌러 확인한다(브라우저 확인 창 없이 같은 자리에서).
 * afterPurge: 상세 화면에서는 지운 뒤 휴지통 목록으로 보낸다.
 */
export function TrashActions({ id, title, afterPurge }: { id: string; title: string; afterPurge?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = (kind: "restore" | "purge") =>
    start(async () => {
      setError(null);
      const res = kind === "restore" ? await restoreLibraryItemAction({ id }) : await purgeLibraryItemAction({ id });
      if (!res.ok) {
        setError(LIBRARY_ERROR_TEXT[res.code]);
        return;
      }
      if (kind === "purge" && afterPurge) router.push(afterPurge);
      else router.refresh();
    });

  return (
    <div className="ds-lib-trash-actions">
      <button className="ds-button ds-button--secondary" type="button" disabled={pending} onClick={() => run("restore")} aria-label={`${title} 되살리기`}>
        되살리기
      </button>
      {confirm ? (
        <button className="ds-button ds-button--danger" type="button" disabled={pending} onClick={() => run("purge")} aria-label={`${title} 영구 삭제 확인`}>
          정말 영구 삭제
        </button>
      ) : (
        <button className="ds-button ds-button--danger" type="button" disabled={pending} onClick={() => setConfirm(true)} aria-label={`${title} 영구 삭제`}>
          영구 삭제
        </button>
      )}
      {error ? <p className="ds-lib-error" role="alert">{error}</p> : null}
    </div>
  );
}
