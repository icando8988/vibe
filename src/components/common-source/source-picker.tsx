import { CHANNEL_LABEL, DRAFT_CHANNELS, DRAFT_STATUS_LABEL, formatUpdatedAt } from "./labels";
import type { DraftChannel, SourceCursor, SourceSummary } from "./types";

/** 다음 쪽 커서를 단추 값 하나로(updated_at|id). 서버로 보낼 때 둘로 나눈다(Backend Q4: 둘 다 보내거나 둘 다 빼기). */
export function encodeCursor(c: SourceCursor): string {
  return `${c.updatedAt}|${c.id}`;
}

export function decodeCursor(v: string | null | undefined): SourceCursor | null {
  if (!v) return null;
  const i = v.lastIndexOf("|");
  if (i <= 0 || i === v.length - 1) return null;
  return { updatedAt: v.slice(0, i), id: v.slice(i + 1) };
}

/**
 * 첫 작성 화면의 '새 원문 / 기존 원문 사용'(§13.1 2번, BE 계약 3절 list_sources, Backend Q4 커서).
 * 단추는 바깥 form에서 처리한다: start=new, intent=search(q), cursor=<다음 쪽>, source_id=<원문>, open_draft=<원문>.
 * 티스토리·워드프레스는 허브 화면(/admin/publish/new?channel=…)에서 같은 부품을 쓴다(Backend Q1 답).
 * 서버 동작 연결 전 화면 부품이다(가짜 자료는 시험에만).
 */
export function SourcePicker({
  channel,
  sources,
  kitPosts,
  query = "",
  nextCursor = null,
  idPrefix = "cs",
}: {
  channel: DraftChannel;
  sources: readonly SourceSummary[];
  kitPosts?: Readonly<Record<string, string>>;
  query?: string;
  nextCursor?: SourceCursor | null;
  idPrefix?: string;
}) {
  const ch = CHANNEL_LABEL[channel];
  return (
    <section className="ds-cs-pick" aria-labelledby={`${idPrefix}-pick`}>
      <h2 id={`${idPrefix}-pick`}>어떤 원문으로 시작할까요?</h2>
      <div className="ds-cs-new">
        <h3>새 원문</h3>
        <p>{`${ch}에서 처음 쓰는 글을 공통 원문으로 저장합니다. 다른 채널에서도 이 원문을 골라 쓸 수 있습니다.`}</p>
        <button className="ds-button ds-button--primary" type="submit" name="start" value="new">새 원문으로 쓰기</button>
      </div>
      <div className="ds-cs-old">
        <h3>기존 원문 사용</h3>
        <p>{`저장된 원문을 골라 ${ch} 초안을 만듭니다. 초안을 고쳐도 원문은 바뀌지 않습니다.`}</p>
        <div className="ds-cs-search">
          <label htmlFor={`${idPrefix}-q`}>제목으로 찾기</label>
          <div className="ds-cs-search-row">
            <input id={`${idPrefix}-q`} type="search" name="q" defaultValue={query} maxLength={100} autoComplete="off" />
            <button className="ds-button ds-button--secondary" type="submit" name="intent" value="search">찾기</button>
          </div>
        </div>
        {sources.length === 0 ? (
          <p className="ds-cs-empty">{query ? `'${query}' 제목의 원문이 없습니다. 다른 낱말로 찾거나 새 원문으로 시작해 주세요.` : "아직 저장된 원문이 없습니다. 새 원문으로 시작해 주세요."}</p>
        ) : (
          <ul className="ds-cs-list">
            {sources.map((s) => (
              <SourceRow key={s.id} s={s} channel={channel} idPrefix={idPrefix} canOpen={Boolean(kitPosts?.[s.id]) || s.hubDraftChannels.includes(channel)} />
            ))}
          </ul>
        )}
        {nextCursor && sources.length > 0 ? (
          <p className="ds-cs-more">
            <button className="ds-button ds-button--secondary" type="submit" name="cursor" value={encodeCursor(nextCursor)}>다음 원문 더 보기</button>
          </p>
        ) : null}
      </div>
    </section>
  );
}

function SourceRow({ s, channel, idPrefix, canOpen }: { s: SourceSummary; channel: DraftChannel; idPrefix: string; canOpen: boolean }) {
  const ch = CHANNEL_LABEL[channel];
  const titleId = `${idPrefix}-src-${s.id}`;
  const others = DRAFT_CHANNELS.filter((c) => s.drafts[c]);
  const when = formatUpdatedAt(s.updatedAt);
  return (
    <li className="ds-cs-item">
      <h4 className="ds-cs-title" id={titleId}>{s.title}</h4>
      <ul className="ds-cs-meta">
        <li><span className="ds-pp-badge">{`원문 v${s.version}`}</span></li>
        <li>{`처음 쓴 곳 ${CHANNEL_LABEL[s.originChannel]}`}</li>
        <li>{s.imageCount > 0 ? `사진 ${s.imageCount}장` : "사진 없음"}</li>
        {when ? <li><time dateTime={s.updatedAt}>{`${when} 고침`}</time></li> : null}
      </ul>
      {others.length > 0 ? (
        <ul className="ds-cs-drafts" aria-label="채널 초안">
          {others.map((c) => (
            <li key={c}>{`${CHANNEL_LABEL[c]} ${DRAFT_STATUS_LABEL[s.drafts[c]!]}`}</li>
          ))}
        </ul>
      ) : null}
      {canOpen ? (
        <div className="ds-cs-row-act">
          <p>{`이 원문으로 만든 ${ch} 초안이 이미 있습니다.`}</p>
          <button className="ds-button ds-button--secondary" type="submit" name="open_draft" value={s.id} aria-describedby={titleId}>{`${ch} 초안 열기`}</button>
        </div>
      ) : (
        <div className="ds-cs-row-act">
          <button className="ds-button ds-button--secondary" type="submit" name="source_id" value={s.id} aria-describedby={titleId}>{`이 원문으로 ${ch} 초안 만들기`}</button>
        </div>
      )}
    </li>
  );
}
