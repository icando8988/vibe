import Link from "next/link";
import { httpsHref } from "@/app/admin/automation/threads/threads-automation-model";
import { PUBLISH_PAUSED_NOTE, blockText, jobHref, offReasonLines, publishPanelMode, type ThreadsPublishState } from "./threads-publish-model";

/**
 * 쓰레드 '지금 발행' 칸(Backend 계약 BE-THREADS-AUTOMATION-CONTRACT 6절). 원고의 쓰레드 초안 화면에 둔다.
 * - 게시가 꺼져 있으면 단추를 그리지 않고 '게시 꺼짐'과 이유만(누를 수 없는 가짜 단추 없음).
 * - 같은 원고에 진행 중·확인 중·실패·게시된 작업이 있으면 단추를 숨기고 그 작업 화면으로 안내(다시 게시 방지).
 * - 승인된 최신 초안만 발행. 실제 게시 확인 칸을 체크해야 보낸다(서버도 confirmPublish=on을 다시 검사).
 * - 본문·토큰은 이 칸에 싣지 않는다. 게시 주소는 https일 때만 링크.
 */
export function ThreadsPublishPanel({
  state,
  approved,
  draftRevisionId,
  contentId,
  reviewHref,
  action,
}: {
  state: ThreadsPublishState;
  /** 이 초안 판이 승인된 최신 판인지(화면 판정, 최종 판단은 서버·DB) */
  approved: boolean;
  draftRevisionId: string;
  contentId: string;
  reviewHref: string;
  action?: (formData: FormData) => void | Promise<void>;
}) {
  const mode = publishPanelMode(state, approved, Boolean(action));
  const job = state.status === "ok" ? state.latestJob : null;
  const jobLink = job ? jobHref(job.jobId) : null;
  const postLink = job && state.status === "ok" && state.block === "published" ? httpsHref(job.externalUrl) : null;
  return (
    <section aria-labelledby="threads-publish-title" className="dc-panel dc-block">
      <h2 id="threads-publish-title">지금 발행</h2>
      {mode === "unknown" ? <p className="ds-muted">게시 상태를 확인하지 못했습니다. 잠시 후 이 화면을 다시 열어 주세요.</p> : null}
      {mode === "off" && state.status === "ok" ? (
        <>
          <p><strong>게시 꺼짐</strong></p>
          <p>지금은 Threads에 게시할 수 없습니다.</p>
          <ul>
            {offReasonLines(state.off).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="ds-muted">{PUBLISH_PAUSED_NOTE}</p>
        </>
      ) : null}
      {mode === "blocked" && state.status === "ok" ? (
        <>
          <p>{blockText(state.block)}</p>
          {jobLink || postLink ? (
            <ul>
              {jobLink ? (
                <li>
                  <Link className="ds-text-link" href={jobLink}>작업 화면 열기</Link>
                </li>
              ) : null}
              {postLink ? (
                <li>
                  <a className="ds-text-link" href={postLink} target="_blank" rel="noopener noreferrer">
                    게시한 글 보기<span className="ds-visually-hidden"> (새 창에서 열림)</span>
                  </a>
                </li>
              ) : null}
            </ul>
          ) : null}
        </>
      ) : null}
      {mode === "not_approved" ? (
        <p>
          승인된 초안만 발행할 수 있습니다. <Link className="ds-text-link" href={reviewHref}>승인 검토로 이동</Link>
        </p>
      ) : null}
      {mode === "preparing" ? <p className="ds-muted">발행 기능은 준비 중입니다.</p> : null}
      {mode === "ready" && action ? (
        <form action={action}>
          <input type="hidden" name="draftRevisionId" value={draftRevisionId} />
          <input type="hidden" name="contentId" value={contentId} />
          <label className="ds-confirm-check">
            <input type="checkbox" name="confirmPublish" required />
            <span>Threads에 실제로 게시합니다. 게시한 글은 이 화면에서 되돌릴 수 없습니다.</span>
          </label>
          <div className="ds-actions">
            <button type="submit" className="ds-button ds-button--primary">지금 발행</button>
          </div>
          <p className="ds-muted dc-reason">결과가 확실하지 않으면 다시 누르지 말고 작업 화면에서 확인해 주세요.</p>
        </form>
      ) : null}
    </section>
  );
}
