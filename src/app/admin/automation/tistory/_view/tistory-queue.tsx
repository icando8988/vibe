import Link from "next/link";
import { StatusNotice } from "@/components/status-notice";
import type { TistoryQueueCursor, TistoryQueueEntry } from "@/server/publish-hub/service";
import { BASE, longWhen, SETTINGS_HREF, statusBadge } from "@/app/admin/publish/_view/labels";
import { PhBadge } from "@/app/admin/publish/_view/shell";
import { parseTistoryQueueCursor } from "@/lib/publish-hub/tistory-cursor";
import type { TistoryConnectionView } from "@/server/publish-hub/tistory-extension";
import { TistoryAccount } from "./tistory-account";

export const TISTORY_PATH = "/admin/automation/tistory";
/** 티스토리 원문 고르기(공통 원문, pickerHref("tistory")와 같은 주소). */
export const TISTORY_PICK_HREF = "/admin/publish/new?channel=tistory";
export type TistoryQueueResult =
  | { ok: true; rows: TistoryQueueEntry[]; total: number; next: TistoryQueueCursor | null; paged: boolean }
  | { ok: false; message: string };

/** 원문 화면의 티스토리 줄(복사·주소 기록 칸) 바로 가기. */
export const tistoryTargetHref = (itemId: string) => `${BASE}/${encodeURIComponent(itemId)}#target-tistory`;
/** 다음 목록 주소: DB가 준 위치(대기 시작 시각 글자, 줄 번호) 그대로. */
export const tistoryNextHref = (c: TistoryQueueCursor) => `${TISTORY_PATH}?${new URLSearchParams({ after_at: c.waitingSince, after_id: c.targetId }).toString()}`;

/** 주소의 다음 목록 위치. 서버와 같은 엄격한 검사(R3): 둘 다 DB 모양이면 위치, 하나라도 틀리거나 없으면 null(처음 목록). */
export const tistoryQueueCursor = parseTistoryQueueCursor;

const BADGE = statusBadge({ status: "needs_human", platform: "tistory", scheduledAt: null }, "list");

/** 티스토리 입구 본문: 하는 일 안내, 대기 목록(제목·대기 상태·작업 링크), 다음 목록, 빈 목록·실패 안내, 연결 설정 링크. */
const jobLabel: Record<string, string> = { queued: "대기", active: "입력 중", ready: "입력 완료", publishing: "발행 중", published: "발행 완료", failed: "중단", uncertain: "발행 확인 필요" };

export function TistoryQueue({ result, connection }: { result: TistoryQueueResult; connection?: TistoryConnectionView | null }) {
  return (
    <div className="ds-pp-page ds-ph-root">
      {connection === undefined ? null : <section className="ds-ph-section" aria-labelledby="tistory-automation-title">
        <h2 id="tistory-automation-title">자동포스팅</h2>
        {connection ? <>
          <a className="ds-text-link" href="/api/admin/automation/tistory/extension-download">티스토리 크롬 확장 받기</a>
          <p>블로그를 등록한 뒤, 설치한 확장에 연결 코드를 붙여 넣고 크롬에서 티스토리에 로그인하세요.</p>
          <TistoryAccount blogName={connection.blogName} expired={connection.expired} />
          {connection.jobs.length > 0 ? <ul className="ds-ph-items">
            {connection.jobs.map(job => <li className="ds-ph-item" key={job.id}>
              <strong>{job.title}</strong> · {jobLabel[job.state] ?? job.state}
              {job.url ? <> · <a className="ds-text-link" href={job.url}>게시글 보기</a></> : null}
              {job.hubConfirmed === false ? <p>발행 허브 상태도 확인해 주세요.</p> : null}
            </li>)}
          </ul> : null}
        </> : <p className="ds-muted">자동포스팅 연결 상태를 불러오지 못했습니다.</p>}
      </section>}
      <div className="ds-ph-top">
        <p>수동 발행 대기 글은 복사해 티스토리에서 직접 올리고, 올린 주소를 적어 두세요.</p>
        <Link className="ds-text-link" href={SETTINGS_HREF}>연결 설정</Link>
      </div>
      {/* 공통 원문에서 시작: 기존 원문 고르기(새 원문은 그 화면에서, 저장 뒤 티스토리 초안 만들기 확인으로 이어짐) */}
      <p className="ds-tq-start">
        <Link className="ds-button ds-button--secondary" href={TISTORY_PICK_HREF}>원문 골라 티스토리 글 시작</Link>
      </p>
      {!result.ok ? (
        <StatusNotice tone="error" title="티스토리 대기 목록을 불러오지 못했습니다">
          <p>{result.message}</p>
        </StatusNotice>
      ) : null}
      <section className="ds-ph-section" aria-labelledby="tistory-queue-title">
        <h2 id="tistory-queue-title">직접 올릴 글{result.ok ? ` ${result.total}건` : ""}</h2>
        {result.ok && result.rows.length ? (
          <>
            <p className="ds-pp-when">오래 기다린 글부터 보입니다.</p>
            <ul className="ds-ph-items">
              {result.rows.map((r) => (
                <li key={r.targetId} className="ds-ph-item">
                  <div className="ds-ph-item-head">
                    <h3><Link href={tistoryTargetHref(r.itemId)}>{r.title || "(제목 없음)"}</Link></h3>
                    <PhBadge badge={BADGE} />
                  </div>
                  <p className="ds-pp-when">
                    {`${longWhen(r.waitingSince)}부터 기다림`}
                    {r.copiedAt ? `, ${longWhen(r.copiedAt)} 본문 복사함` : ", 아직 복사 안 함"}
                  </p>
                  <p><Link className="ds-text-link" href={tistoryTargetHref(r.itemId)}>복사하고 올린 주소 적기</Link></p>
                </li>
              ))}
            </ul>
          </>
        ) : result.ok ? (
          <>
            <p className="ds-muted">
              {result.paged ? "이 뒤로는 기다리는 글이 없습니다." : "티스토리에서 직접 올릴 글이 없습니다. 여러 곳 발행에서 원문을 열고 티스토리를 고르면 여기에 나옵니다."}
            </p>
            {result.paged ? null : <p><Link className="ds-text-link" href={BASE}>여러 곳 발행으로 이동</Link></p>}
          </>
        ) : null}
        {result.ok && (result.next || result.paged) ? (
          <p className="ds-cs-more ds-tq-more">
            {result.next ? <Link className="ds-text-link" href={tistoryNextHref(result.next)}>다음 목록</Link> : null}
            {result.paged ? <Link className="ds-text-link" href={TISTORY_PATH}>처음 목록으로</Link> : null}
          </p>
        ) : null}
      </section>
    </div>
  );
}
