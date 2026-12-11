import { OverwriteConfirm, SourceVersionBar } from "@/components/common-source/source-version-bar";
import { RevisionList } from "@/components/common-source/revision-list";
import { SourceErrorNotice } from "@/components/common-source/source-error";
import { isLocked, toSourceError } from "@/components/common-source/labels";
import type { DraftSourceInfo, DraftStatus, SourceError, TargetRevision } from "@/components/common-source/types";
import type { HubTarget } from "@/server/publish-hub/core";
import { refreshTargetAction, restoreRevisionAction } from "../source-actions";
import { PLATFORM_NAME, PLATFORM_ORDER } from "../_view/labels";

/**
 * 원문 상세(/admin/publish/[id])의 '채널 초안과 원문' 칸(FRONT-COMMON-SOURCE 화면 연결, Codex-master msg_b4e9d62ffc34·msg_06f39deb7474).
 * - 참조 원문은 이 화면의 원문 하나다. 띠에는 원문 id·제목·보관 상태와 초안의 sourceVersion·latestVersion·stale·edited(Backend 37187bf6 HubTarget)를 그대로 넘긴다.
 *   camelCase HubTarget을 원시 DB 해석기(draftInfoFromTarget)에 다시 넣지 않는다.
 * - 갱신 제출: 초안 version과 원문 latestVersion. 손으로 고친 초안이면 서버가 바뀌는 칸과 두 판 번호를 돌려주고(주소 cs_confirm·cs_tv·cs_sv),
 *   확인 칸의 [최신 원문으로 바꾸기]는 그 두 판 번호로 overwrite_confirmed=1을 보낸다. [그대로 두기]는 아무것도 바꾸지 않는다.
 * - 원문과 잇지 않은 초안(sourceVersion null)은 이 칸에 나오지 않는다.
 */
const DRAFT_STATUSES: readonly DraftStatus[] = ["draft", "queued", "publishing", "published", "needs_human", "failed", "cancelled", "unknown"];
const asStatus = (s: string): DraftStatus => (DRAFT_STATUSES as readonly string[]).includes(s) ? (s as DraftStatus) : "unknown";

export function draftInfo(t: HubTarget, source: { id: string; title: string; archived: boolean }): DraftSourceInfo | null {
  if (t.sourceVersion === null) return null;
  return {
    sourceId: source.id,
    sourceTitle: source.title || "(제목 없음)",
    sourceVersion: t.sourceVersion,
    latestVersion: t.latestVersion ?? t.sourceVersion,
    stale: t.stale,
    edited: t.edited,
    archived: source.archived,
    status: asStatus(t.status),
  };
}

/**
 * 주소로 연 확인 칸이 지금도 유효한지(Codex-test msg_3513ea01ccd9). 확인을 연 뒤 원문이 보관되거나 초안이 발행·잠기거나
 * 원문·초안 판이 바뀌면 확인 칸을 닫고 지금 상태 안내만 보인다. 서버도 두 판 번호로 다시 거절한다(VERSION_CONFLICT·CONFLICT).
 */
export function confirmStillValid(t: HubTarget, info: DraftSourceInfo, c: { targetVersion: number; sourceVersion: number }): boolean {
  return !info.archived && !isLocked(info.status) && info.stale && c.targetVersion === t.version && c.sourceVersion === info.latestVersion;
}

/** 주소의 cs_* 값 → 그 초안 하나에 보일 확인 칸 또는 오류(다른 초안에는 보이지 않는다). */
export type DraftSourceQuery = { targetId: string; confirm: { fields: string[]; targetVersion: number; sourceVersion: number } | null; error: SourceError | null };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const pos = (v: string | undefined) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
export function draftSourceQuery(sp: Record<string, string | string[] | undefined>): DraftSourceQuery | null {
  const targetId = one(sp.cs_target);
  const code = one(sp.cs_error);
  if (!targetId) return code ? { targetId: "", confirm: null, error: toSourceError(code === "UNKNOWN" ? one(sp.cs_raw) ?? "" : code) } : null;
  if (code) return { targetId, confirm: null, error: toSourceError(code === "UNKNOWN" ? one(sp.cs_raw) ?? "" : code) };
  const tv = pos(one(sp.cs_tv)), sv = pos(one(sp.cs_sv)), keys = one(sp.cs_confirm);
  // 두 판 번호가 없거나 망가지면 확인 칸을 열지 않는다(확인 없이 덮어쓰지 않게)
  if (keys === undefined || tv === null || sv === null) return null;
  return { targetId, confirm: { fields: keys.split(",").filter(Boolean), targetVersion: tv, sourceVersion: sv }, error: null };
}

export function DraftSources({ source, targets, revisions, query }: {
  source: { id: string; title: string; archived: boolean };
  targets: readonly HubTarget[];
  revisions: Readonly<Record<string, readonly TargetRevision[]>>;
  query: DraftSourceQuery | null;
}) {
  const rows = PLATFORM_ORDER.flatMap((p) => targets.filter((t) => t.platform === p))
    .map((t) => ({ t, info: draftInfo(t, source) }))
    .filter((r): r is { t: HubTarget; info: DraftSourceInfo } => r.info !== null);
  const loose = query && query.targetId === "" && query.error ? query.error : null;
  if (rows.length === 0 && !loose) return null;
  return (
    <section className="ds-ph-section" aria-labelledby="cs-drafts-title">
      <h2 id="cs-drafts-title">채널 초안과 원문</h2>
      {loose ? <SourceErrorNotice error={loose} /> : null}
      <ul className="ds-cs-drafts">
        {rows.map(({ t, info }) => {
          const mine = query && query.targetId === t.id ? query : null;
          const hidden = (
            <>
              <input type="hidden" name="source_id" value={source.id} />
              <input type="hidden" name="target_id" value={t.id} />
            </>
          );
          return (
            <li key={t.id} aria-labelledby={`cs-draft-${t.id}`}>
              <h3 id={`cs-draft-${t.id}`}>{PLATFORM_NAME[t.platform]}</h3>
              <form action={refreshTargetAction}>
                {hidden}
                <input type="hidden" name="expected_target_version" value={String(t.version)} />
                <input type="hidden" name="expected_source_version" value={String(info.latestVersion)} />
                <SourceVersionBar info={info} />
              </form>
              {mine?.confirm && !confirmStillValid(t, info, mine.confirm) ? (
                <div className="ds-notice ds-cs-done" role="status">
                  <p>확인한 뒤 원문이나 이 초안이 바뀌어 확인을 닫았습니다. 위 띠의 지금 상태를 보고, 필요하면 다시 갱신하세요.</p>
                </div>
              ) : null}
              {mine?.confirm && confirmStillValid(t, info, mine.confirm) ? (
                <form action={refreshTargetAction}>
                  {hidden}
                  <input type="hidden" name="overwrite_confirmed" value="1" />
                  <OverwriteConfirm fields={mine.confirm.fields} sourceVersion={mine.confirm.sourceVersion} targetVersion={mine.confirm.targetVersion} idPrefix={`cs-${t.id}`} />
                </form>
              ) : null}
              {mine?.error ? (
                <form action={refreshTargetAction}>
                  {hidden}
                  <input type="hidden" name="expected_target_version" value={String(t.version)} />
                  <input type="hidden" name="expected_source_version" value={String(info.latestVersion)} />
                  <SourceErrorNotice error={mine.error} />
                </form>
              ) : null}
              {revisions[t.id]?.length ? (
                <form action={restoreRevisionAction}>
                  {hidden}
                  <input type="hidden" name="expected_target_version" value={String(t.version)} />
                  <RevisionList revisions={revisions[t.id] ?? []} locked={isLocked(info.status) || info.archived} />
                </form>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
