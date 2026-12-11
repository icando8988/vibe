"use client";

import { useState } from "react";
import type { TistoryHandoff } from "@/server/publish-hub/service";
import { recordTistoryCopyAction } from "../actions";
import { queueTistoryAction } from "@/app/admin/automation/tistory/actions";

export function TistoryHandoffPanel({ targetId, handoff }: { targetId: string; handoff: TistoryHandoff }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(handoff.copiedAt ? "본문 복사 기록이 있습니다." : "");

  async function copyBody() {
    setBusy(true);
    try {
      await navigator.clipboard.writeText(handoff.html);
    } catch {
      setMessage("자동 복사를 하지 못했습니다. 본문 HTML 칸에서 직접 복사해 주세요.");
      setBusy(false);
      return;
    }
    try {
      const saved = await recordTistoryCopyAction(targetId, handoff.packageHash);
      setMessage(saved.ok ? "본문 HTML을 복사했습니다." : `본문을 복사했습니다. 복사 기록: ${saved.message}`);
    } catch {
      setMessage("본문을 복사했습니다. 복사 기록을 저장하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  async function queuePublication() {
    setBusy(true);
    try {
      const saved = await queueTistoryAction(targetId, handoff.packageHash);
      setMessage(saved.message);
    } catch {
      setMessage("자동포스팅 요청 결과를 확인하지 못했습니다. 티스토리 메뉴에서 진행 상태를 확인해 주세요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="ds-pp-act">
      <summary>티스토리에서 마무리</summary>
      <p>제목과 태그를 옮기고, 티스토리 편집기의 HTML 모드에 본문을 붙여 넣은 뒤 직접 발행해 주세요.</p>
      {handoff.writeUrl ? <a className="ds-ph-link" href={handoff.writeUrl} target="_blank" rel="noopener noreferrer">티스토리 글쓰기 열기</a> : null}
      <label>제목<input readOnly value={handoff.title} /></label>
      <label>본문 HTML<textarea readOnly value={handoff.html} rows={5} /></label>
      <label>태그<input readOnly value={handoff.tags.join(", ")} /></label>
      <button type="button" className="ds-button ds-button--primary" disabled={busy} onClick={queuePublication}>연결한 블로그에 공개 자동포스팅</button>
      <button type="button" className="ds-button ds-button--secondary" disabled={busy} onClick={copyBody}>본문 HTML 복사</button>
      <p role="status">{message}</p>
    </details>
  );
}
