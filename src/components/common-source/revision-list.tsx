import { formatUpdatedAt } from "./labels";
import type { TargetRevision } from "./types";

/**
 * 이전 초안 목록과 되돌리기(Backend Q3 답 list_target_revisions·restore_target_revision, 최근 10개).
 * 닫힌 details로 그린다. [이 판으로 되돌리기] = restore_revision=<판 번호>. 되돌리면 지금 초안도 보관되고, 되돌린 초안은 '손으로 고침'이 된다.
 */
export function RevisionList({ revisions, locked = false }: { revisions: readonly TargetRevision[]; locked?: boolean }) {
  if (revisions.length === 0) return null;
  return (
    <details className="ds-pp-act ds-cs-revs">
      <summary>{`이전 초안 ${revisions.length}개`}</summary>
      <p className="ds-cs-ver-note">되돌려도 지금 초안은 이 목록에 남습니다.</p>
      <ol className="ds-cs-rev-list">
        {revisions.map((r) => (
          <li key={r.revision}>
            <span className="ds-cs-rev-when">
              <span>{`${formatUpdatedAt(r.createdAt)} 보관`}</span>
              {r.sourceVersion ? <span>{`원문 v${r.sourceVersion}`}</span> : null}
            </span>
            {locked ? null : (
              <button className="ds-button ds-button--secondary" type="submit" name="restore_revision" value={String(r.revision)}>이 판으로 되돌리기</button>
            )}
          </li>
        ))}
      </ol>
      {locked ? <p className="ds-cs-locked">발행 중이거나 끝난 초안은 되돌릴 수 없습니다.</p> : null}
    </details>
  );
}
