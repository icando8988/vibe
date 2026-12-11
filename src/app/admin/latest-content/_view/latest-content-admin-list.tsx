"use client";
/**
 * 최신콘텐츠 노출 관리 목록(LATEST-CONTENT R4). 시안 DESIGN-ADMIN-LATEST-CONTENT-20261211 R2.
 * - 행마다 작은 양식(key·hidden 두 칸)을 서버 동작 하나로 보낸다. 제출은 onSubmit에서 FormData를 만들어 startTransition으로(홈 편집과 같은 방식).
 * - 처리 중에는 누른 행의 단추만 잠그고 '처리 중…'으로 바꾼다(다른 행은 그대로, 같은 행 두 번 누름 방지).
 * - 성공하면 서버 동작이 이 화면을 다시 그리게 해서 새 data로 배지·단추가 바뀐다. 결과 안내: 성공은 role="status", 실패는 role="alert"(사용자 동작 뒤 바뀌는 안내라 알림을 둔다).
 * - 거르기(채널·중지됨만)는 주소를 바꾸는 링크다. 칩 개수는 지금 거르기 조건에서 화면에 그리는 행 수와 같다.
 */
import Link from "next/link";
import { startTransition, useActionState, useState, type FormEvent } from "react";
import { StatusNotice } from "@/components/status-notice";
import { LATEST_CONTENT_LABEL, formatKstDate, postHeading } from "@/components/latest-content-feed";
import { LATEST_CONTENT_CHANNELS, type LatestContentChannel } from "@/lib/content/latest-content";
import {
  INITIAL_LATEST_CONTENT_VISIBILITY_STATE, LATEST_CONTENT_VISIBILITY_NOTICE_TEXT,
  type LatestContentAdminData, type LatestContentAdminItem, type LatestContentVisibilityState,
} from "@/server/latest-content/admin-core";
import { ADMIN_LATEST_PATH, adminFilterHref, adminHiddenPageHref } from "./latest-content-admin-params";

export type LatestContentVisibilityAction = (prev: LatestContentVisibilityState, fd: FormData) => Promise<LatestContentVisibilityState>;
const idle: LatestContentVisibilityAction = async (prev) => prev;


const SUCCESS = new Set(["hidden", "shown", "unchanged"]);

function Row({ item, busy, locked, onSubmit }: { item: LatestContentAdminItem; busy: boolean; locked: boolean; onSubmit: (e: FormEvent<HTMLFormElement>) => void }) {
  const { heading, excerpt } = postHeading(item);
  const label = LATEST_CONTENT_LABEL[item.channel];
  const date = formatKstDate(item.publishedAt);
  const verb = item.hidden ? "다시 노출" : "노출 중지";
  return (
    <li className="ds-alc-item" aria-busy={busy || undefined}>
      <div className="ds-alc-body">
        <p className="ds-lc-meta">
          <span className={`ds-lc-ch ds-lc-ch--${item.channel}`}>{label}</span>
          <span className={item.hidden ? "ds-alc-state ds-alc-state--off" : "ds-alc-state ds-alc-state--on"}>{item.hidden ? "노출 중지됨" : "노출 중"}</span>
          {date ? <time className="ds-lc-date" dateTime={item.publishedAt}>{date}</time> : null}
          <a className="ds-text-link ds-alc-src" href={item.url} target="_blank" rel="noopener noreferrer">원문 확인 <span aria-hidden="true">↗</span><span className="ds-visually-hidden">(새 창)</span></a>
        </p>
        <h3 className="ds-lc-title">{heading}</h3>
        {excerpt ? <p className="ds-lc-excerpt ds-alc-excerpt">{excerpt}</p> : null}
      </div>
      <form className="ds-alc-form" onSubmit={onSubmit}>
        <input type="hidden" name="key" value={item.key} />
        <input type="hidden" name="hidden" value={item.hidden ? "0" : "1"} />
        <button type="submit" className={item.hidden ? "ds-button ds-button--primary" : "ds-button ds-button--danger"} disabled={locked} aria-label={busy ? undefined : `${verb}: ${heading}`}>
          {busy ? "처리 중…" : verb}
        </button>
      </form>
    </li>
  );
}

export function LatestContentAdminList({ data, channel, hiddenOnly, action }: {
  data: LatestContentAdminData; channel: LatestContentChannel | null; hiddenOnly: boolean; action: LatestContentVisibilityAction | undefined;
}) {
  const [state, dispatch, pending] = useActionState<LatestContentVisibilityState, FormData>(action ?? idle, INITIAL_LATEST_CONTENT_VISIBILITY_STATE);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!action || pending) return;
    const fd = new FormData(e.currentTarget);
    setBusyKey(String(fd.get("key")));
    startTransition(() => dispatch(fd));
  };

  const states = LATEST_CONTENT_CHANNELS.map((c) => data.channels?.[c]);
  if (states.every((s) => s?.state === "error")) {
    return (
      <div className="ds-notice ds-notice--error" role="alert">
        <strong className="ds-notice-title">발행 확인 글 목록을 불러오지 못했습니다</strong>
        <div><p>페이지를 새로고침해 다시 확인해 주세요.</p></div>
      </div>
    );
  }

  const seen = new Set<string>();
  const items = data.items.filter((it) => it && typeof it.key === "string" && !seen.has(it.key) && (LATEST_CONTENT_CHANNELS as readonly string[]).includes(it.channel) && seen.add(it.key));
  const scoped = hiddenOnly ? items.filter((it) => it.hidden) : items;
  const rows = channel ? scoped.filter((it) => it.channel === channel) : scoped;
  const failed = LATEST_CONTENT_CHANNELS.filter((c) => data.channels?.[c]?.state !== "ok");
  const pick = channel ? [channel] : LATEST_CONTENT_CHANNELS;
  let shown = 0;
  let hidden = 0;
  for (const c of pick) {
    const s = data.channels?.[c];
    if (s?.state === "ok") {
      shown += s.shown;
      hidden += s.hidden;
    }
  }

  const notice = state.notice;
  const paged = data.hiddenPage;
  const noticeBox = notice ? (
    SUCCESS.has(notice) ? (
      <StatusNotice key={state.seq} tone="info" title={LATEST_CONTENT_VISIBILITY_NOTICE_TEXT[notice]} announce>{null}</StatusNotice>
    ) : (
      <div key={state.seq} className="ds-notice ds-notice--error" role="alert">
        <strong className="ds-notice-title">{LATEST_CONTENT_VISIBILITY_NOTICE_TEXT[notice]}</strong>
      </div>
    )
  ) : null;

  // 오래된 중지 글 쪽(계약 r4): 그 채널 중지 글 그 쪽 행만 온다. 채널 칩 개수는 뜻이 없어 그리지 않고 이전·다음·처음 목록 링크만 둔다.
  if (paged) {
    const pagedRows = items.filter((it) => it.channel === paged.channel && it.hidden);
    const pager = (
      <nav className="ds-alc-pager" aria-label="중지 글 쪽 넘김">
        {paged.page > 1 ? <Link className="ds-lc-chip" href={adminHiddenPageHref(paged.channel, paged.page - 1)}>{`← ${paged.page - 1}쪽`}</Link> : null}
        <span className="ds-alc-page" aria-current="page">{`${paged.page}쪽`}</span>
        {paged.hasMore ? <Link className="ds-lc-chip" href={adminHiddenPageHref(paged.channel, paged.page + 1)}>{`${paged.page + 1}쪽 →`}</Link> : null}
      </nav>
    );
    return (
      <div className="ds-alc">
        {noticeBox}
        <div className="ds-alc-bar">
          <h2 className="ds-alc-paged-title">{`${LATEST_CONTENT_LABEL[paged.channel]} 노출 중지 글 ${paged.page}쪽`}</h2>
          <Link className="ds-text-link" href={adminFilterHref(paged.channel, true)}>처음 목록으로</Link>
        </div>
        {pager}
        {pagedRows.length > 0 ? (
          <ol className="ds-lc-list">
            {pagedRows.map((it) => <Row key={it.key} item={it} busy={pending && busyKey === it.key} locked={!action || pending} onSubmit={submit} />)}
          </ol>
        ) : (
          <StatusNotice title="이 쪽에는 노출을 중지한 글이 없습니다">
            <p><Link className="ds-text-link" href={adminFilterHref(paged.channel, true)}>처음 목록으로</Link></p>
          </StatusNotice>
        )}
        {pagedRows.length > 0 ? pager : null}
      </div>
    );
  }

  const moreHidden = channel ? data.channels?.[channel]?.state === "ok" && (data.channels[channel] as { hiddenMore?: boolean }).hiddenMore === true : false;
  const anyMore = !channel && LATEST_CONTENT_CHANNELS.some((c) => { const s = data.channels?.[c]; return s?.state === "ok" && s.hiddenMore; });
  return (
    <div className="ds-alc">
      {noticeBox}
      {items.length === 0 && failed.length === 0 ? (
        <StatusNotice title="발행이 확인된 채널 글이 아직 없습니다">
          <p>각 채널에서 발행을 마친 글이 이곳에 자동으로 표시되며 최신콘텐츠 화면에도 보입니다.</p>
        </StatusNotice>
      ) : (
        <>
          <nav className="ds-lc-filters" aria-label="채널 고르기">
            <Link className="ds-lc-chip" href={adminFilterHref(null, hiddenOnly)} aria-current={channel === null ? "true" : undefined}>{`전체 ${scoped.length}`}</Link>
            {LATEST_CONTENT_CHANNELS.map((c) => (
              <Link key={c} className="ds-lc-chip" href={adminFilterHref(c, hiddenOnly)} aria-current={channel === c ? "true" : undefined}>
                {failed.includes(c) ? LATEST_CONTENT_LABEL[c] : `${LATEST_CONTENT_LABEL[c]} ${scoped.filter((it) => it.channel === c).length}`}
              </Link>
            ))}
          </nav>
          <div className="ds-alc-bar">
            <p className="ds-alc-summary">{`노출 중 ${shown}건 · 중지 ${hidden}건`}</p>
            <nav className="ds-alc-scope" aria-label="노출 상태 고르기">
              <Link className="ds-lc-chip" href={adminFilterHref(channel, false)} aria-current={hiddenOnly ? undefined : "true"}>모든 상태</Link>
              <Link className="ds-lc-chip" href={adminFilterHref(channel, true)} aria-current={hiddenOnly ? "true" : undefined}>중지됨만</Link>
            </nav>
          </div>
          {failed.length > 0 ? (
            <p className="ds-lc-partial">일부 채널({failed.map((c) => LATEST_CONTENT_LABEL[c]).join(", ")})을 불러오지 못해 나머지 채널 글만 보여 드립니다.</p>
          ) : null}
          {rows.length > 0 ? (
            <ol className="ds-lc-list">
              {rows.map((it) => <Row key={it.key} item={it} busy={pending && busyKey === it.key} locked={!action || pending} onSubmit={submit} />)}
            </ol>
          ) : (
            <StatusNotice title={hiddenOnly ? "노출을 중지한 글이 없습니다" : "조건에 맞는 글이 없습니다"}>
              <p><Link className="ds-text-link" href={ADMIN_LATEST_PATH}>전체 보기</Link></p>
            </StatusNotice>
          )}
          {moreHidden && channel ? (
            <p className="ds-alc-more"><Link className="ds-text-link" href={adminHiddenPageHref(channel, 2)}>더 오래된 노출 중지 글 보기 <span aria-hidden="true">→</span></Link></p>
          ) : anyMore && hiddenOnly ? (
            <p className="ds-alc-more ds-muted">노출을 중지한 글이 많아 채널마다 최근 500개까지 보입니다. 채널을 고르면 더 오래된 글을 볼 수 있습니다.</p>
          ) : null}
        </>
      )}
    </div>
  );
}
