"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { purgeLibraryItemAction, restoreLibraryItemAction } from "@/app/admin/library/actions";
import { LIBRARY_ERROR_TEXT } from "@/server/library/core";
import { useConfirmArm } from "./confirm-guard";

/**
 * 휴지통 자료의 「되살리기」·「영구 삭제」. 영구 삭제는 한 번 더 눌러 확인한다(브라우저 확인 창 없이 같은 자리에서).
 * afterPurge: 상세 화면에서는 지운 뒤 휴지통 목록으로 보낸다.
 * compact: 목록(카드·표)에서는 작은 글자 단추 「되살리기 | 영구 삭제」 한 줄(Design 12-07 R3). 상세 화면은 큰 단추 그대로.
 */
export function TrashActions({ id, title, afterPurge, compact = false }: { id: string; title: string; afterPurge?: string; compact?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Design 12-07 R4: 「정말 영구 삭제」는 「영구 삭제」와 같은 자리라, 나타난 직후 0.4초는 누름을 받지 않는다(빠른 두 번 누름 방지)
  const guard = useConfirmArm();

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

  if (compact) {
    return (
      <div className="ds-lib-trash-actions ds-lib-acts">
        <button className="ds-lib-act" type="button" disabled={pending} onClick={() => run("restore")} aria-label={`${title} 되살리기`}>
          되살리기
        </button>
        <span className="ds-lib-sep" aria-hidden="true">|</span>
        {confirm ? (
          <button className="ds-lib-act ds-lib-act--danger ds-lib-act--confirm" type="button" disabled={pending} onClick={() => { if (guard.ready()) run("purge"); }} aria-label={`${title} 영구 삭제 확인`}>
            정말 영구 삭제
          </button>
        ) : (
          <button className="ds-lib-act ds-lib-act--danger" type="button" disabled={pending} onClick={() => { guard.arm(); setConfirm(true); }} aria-label={`${title} 영구 삭제`}>
            영구 삭제
          </button>
        )}
        {error ? <p className="ds-lib-error" role="alert">{error}</p> : null}
      </div>
    );
  }

  return (
    <div className="ds-lib-trash-actions">
      <button className="ds-button ds-button--secondary" type="button" disabled={pending} onClick={() => run("restore")} aria-label={`${title} 되살리기`}>
        되살리기
      </button>
      {confirm ? (
        <button className="ds-button ds-button--danger" type="button" disabled={pending} onClick={() => { if (guard.ready()) run("purge"); }} aria-label={`${title} 영구 삭제 확인`}>
          정말 영구 삭제
        </button>
      ) : (
        <button className="ds-button ds-button--danger" type="button" disabled={pending} onClick={() => { guard.arm(); setConfirm(true); }} aria-label={`${title} 영구 삭제`}>
          영구 삭제
        </button>
      )}
      {error ? <p className="ds-lib-error" role="alert">{error}</p> : null}
    </div>
  );
}
