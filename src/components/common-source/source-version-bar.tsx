import { DRAFT_STATUS_LABEL, fieldNames, isLocked } from "./labels";
import { SourceErrorNotice } from "./source-error";
import type { DraftSourceInfo, RefreshOutcome } from "./types";

/**
 * 채널 초안 위 '참조 원문 vN' 띠(§13.1, BE 계약 2-3 stale·R2 보완 3).
 * 새 버전이 있고 갱신 가능한 상태일 때만 [최신 원문으로 갱신](intent=refresh)을 보인다.
 */
export function SourceVersionBar({ info }: { info: DraftSourceInfo }) {
  const locked = isLocked(info.status);
  // 보관된 원문은 서버가 갱신을 ARCHIVED로 거절하므로 단추를 숨기고 이유만(Codex-test 부품 검수 2번)
  const canRefresh = info.stale && !locked && !info.archived;
  return (
    <section className="ds-cs-ver" aria-label="참조 원문">
      <p className="ds-cs-ver-head">
        <span className="ds-pp-badge">{`참조 원문 v${info.sourceVersion}`}</span>
        <span className="ds-cs-ver-title">{info.sourceTitle}</span>
      </p>
      <p className="ds-cs-ver-note">이 초안을 고쳐도 공통 원문과 다른 채널 초안은 바뀌지 않습니다.</p>
      {info.archived ? <p className="ds-cs-locked">원문이 보관돼 이 초안은 갱신할 수 없습니다. 초안은 그대로 쓸 수 있습니다.</p> : null}
      {canRefresh ? (
        <div className="ds-cs-stale">
          <p><strong>{`새 원문 버전(v${info.latestVersion}) 있음`}</strong></p>
          <p>갱신하면 이 초안을 최신 원문으로 다시 만듭니다. 누르기 전에는 바뀌지 않습니다.</p>
          {info.edited ? <p>손으로 고친 초안이라, 갱신 전에 바뀌는 칸을 한 번 더 보여 드립니다.</p> : null}
          <button className="ds-button ds-button--secondary" type="submit" name="intent" value="refresh">최신 원문으로 갱신</button>
        </div>
      ) : null}
      {info.stale && locked && !info.archived ? (
        <p className="ds-cs-locked">{`새 원문 버전(v${info.latestVersion})이 있지만, 이 초안은 '${DRAFT_STATUS_LABEL[info.status]}' 상태라 갱신할 수 없습니다.`}</p>
      ) : null}
    </section>
  );
}

/**
 * 손으로 고친 초안을 최신 원문으로 덮기 전 확인(R2 보완 3 NEEDS_CONFIRM changed_keys). 브라우저 확인 창 대신 화면 안 칸.
 * [최신 원문으로 바꾸기] = intent=refresh_confirmed(overwrite_confirmed=true로 다시 호출), [그대로 두기] = intent=keep.
 * 확인한 두 판 번호를 함께 보낸다(Codex-test 검토 3번): expected_source_version = 확인 화면에서 본 원문 판, expected_target_version = 본 초안 판.
 * 그사이 어느 쪽이든 바뀌면 서버가 쓰기 없이 거절(VERSION_CONFLICT·CONFLICT)하고 화면은 새로 불러와 다시 확인시킨다.
 */
export function OverwriteConfirm({ fields, sourceVersion, targetVersion, idPrefix = "cs" }: { fields: readonly string[]; sourceVersion: number; targetVersion: number; idPrefix?: string }) {
  const names = fieldNames(fields);
  return (
    <section className="ds-notice ds-notice--warning ds-cs-confirm" aria-labelledby={`${idPrefix}-confirm`}>
      <h3 className="ds-notice-title" id={`${idPrefix}-confirm`}>손으로 고친 내용이 최신 원문으로 바뀝니다</h3>
      {names.length > 0 ? <p>{`바뀌는 칸: ${names.join(", ")}`}</p> : null}
      <p>{`원문 v${sourceVersion} 내용으로 이 초안을 다시 만듭니다. 바꾸기 전 초안은 기록으로 남깁니다.`}</p>
      <input type="hidden" name="expected_source_version" value={String(sourceVersion)} />
      <input type="hidden" name="expected_target_version" value={String(targetVersion)} />
      <div className="ds-cs-confirm-acts">
        <button className="ds-button ds-button--primary" type="submit" name="intent" value="refresh_confirmed">최신 원문으로 바꾸기</button>
        <button className="ds-button ds-button--secondary" type="submit" name="intent" value="keep">그대로 두기</button>
      </div>
    </section>
  );
}

/**
 * 갱신 결과 그리기(Codex-test 부품 검수 1번): confirm → OverwriteConfirm(서버가 준 바뀌는 칸·두 판 번호 그대로), error → 오류 안내, done → 알림 줄.
 * server action이 parseRefreshResponse로 만든 RefreshOutcome을 그대로 넘긴다.
 */
export function RefreshOutcomeView({ outcome, idPrefix = "cs" }: { outcome: RefreshOutcome; idPrefix?: string }) {
  if (outcome.kind === "confirm") {
    return <OverwriteConfirm fields={outcome.changedKeys} sourceVersion={outcome.sourceVersion} targetVersion={outcome.targetVersion} idPrefix={idPrefix} />;
  }
  if (outcome.kind === "error") return <SourceErrorNotice error={outcome.error} />;
  return (
    <div className="ds-notice ds-cs-done" role="status">
      <p>최신 원문으로 갱신했습니다.</p>
    </div>
  );
}
