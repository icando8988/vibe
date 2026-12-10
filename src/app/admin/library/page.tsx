import type { Metadata } from "next";
import Link from "next/link";
import { PageMain } from "../../_components/page-main";
import { StatusNotice } from "@/components/status-notice";
import { LIBRARY_BAND, libraryGate } from "@/components/library/gate";
import { LibraryCard, LibraryTable } from "@/components/library/library-items";
import { FORMAT_OPTIONS, REF_KIND_OPTIONS, SORT_OPTIONS, TAB_OPTIONS, formatBytes } from "@/components/library/format";
import { LIBRARY_ERROR_TEXT, type LibraryFormat, type LibraryRefKind, type LibrarySort, type LibraryTab } from "@/server/library/core";
import { listLibraryItems } from "@/server/library/service";

export const metadata: Metadata = { title: "자료실", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type Search = { tab?: string; kind?: string; fmt?: string; tag?: string; q?: string; sort?: string; view?: string; page?: string };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const pick = <T extends string>(v: string | undefined, list: readonly { key: T }[], fallback?: T) => (list.some((x) => x.key === v) ? (v as T) : fallback);

/**
 * 자료실 목록(주인님 12-06 시안 승인: 기본 탭 '전체', 카드·표 보기 바꾸기). 거르기·보기는 주소 조건(GET)이라 스크립트 없이도 된다.
 * 데이터는 Backend listLibraryItems(BE-LIBRARY-IMPL) 그대로.
 */
export default async function LibraryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await libraryGate("자료실", "/admin/library", true);
  if (gate) return gate;

  const raw = await searchParams;
  const s: Search = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, one(v)]));
  const tab: LibraryTab = pick(s.tab, TAB_OPTIONS, "all")!;
  const refKind: LibraryRefKind | undefined = tab === "reference" ? pick(s.kind, REF_KIND_OPTIONS) : undefined;
  const format: LibraryFormat | undefined = pick(s.fmt, FORMAT_OPTIONS);
  const sort: LibrarySort = pick(s.sort, SORT_OPTIONS, "latest")!;
  const view = s.view === "table" ? "table" : "grid";
  const tag = s.tag?.trim() || undefined;
  const q = s.q?.trim() || undefined;
  const page = Math.max(1, Number.parseInt(s.page ?? "1", 10) || 1);

  const res = await listLibraryItems({ tab, refKind, format, tag, q, sort, page });

  /** 지금 조건을 지키며 일부만 바꾼 주소 */
  const href = (over: Partial<Record<keyof Search, string | undefined>>) => {
    const next: Record<string, string | undefined> = { tab: tab === "all" ? undefined : tab, kind: refKind, fmt: format, tag, q, sort: sort === "latest" ? undefined : sort, view: view === "grid" ? undefined : view, ...over };
    if (next.tab !== "reference") next.kind = undefined;
    const qs = new URLSearchParams(Object.entries(next).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""));
    const str = qs.toString();
    return str ? `/admin/library?${str}` : "/admin/library";
  };

  if (!res.ok) {
    return (
      <PageMain title="자료실" band={LIBRARY_BAND} adminWords>
        <StatusNotice tone="error" title="자료 목록을 불러오지 못했습니다">
          <p>{LIBRARY_ERROR_TEXT[res.code]}</p>
        </StatusNotice>
      </PageMain>
    );
  }

  const tabLabel = TAB_OPTIONS.find((t) => t.key === tab)!.label;
  const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
  const usedPct = Math.min(100, (res.usage.usedBytes / res.usage.quotaBytes) * 100);
  const filtered = Boolean(refKind || format || tag || q);

  return (
    <PageMain title="자료실" band={LIBRARY_BAND} adminWords>
      <div className="ds-lib">
        <div className="ds-lib-top">
          <nav className="ds-lib-tabs" aria-label="자료 구분">
            {TAB_OPTIONS.map((t) => (
              <Link key={t.key} href={href({ tab: t.key === "all" ? undefined : t.key, page: undefined, kind: undefined })} aria-current={t.key === tab ? "page" : undefined}>
                {t.label} <span className="ds-lib-count">{res.counts[t.key]}</span>
              </Link>
            ))}
          </nav>
          <Link className="ds-button ds-button--primary ds-lib-upload" href="/admin/library/upload">파일 올리기</Link>
        </div>

        <div className="ds-lib-usage">
          <p><strong>사용 중 {formatBytes(res.usage.usedBytes)}</strong> / {formatBytes(res.usage.quotaBytes)} <span className="ds-muted">(휴지통 포함)</span></p>
          <div className="ds-lib-usage-bar" role="meter" aria-label="자료실 사용량" aria-valuemin={0} aria-valuemax={res.usage.quotaBytes} aria-valuenow={res.usage.usedBytes} aria-valuetext={`${formatBytes(res.usage.quotaBytes)} 중 ${formatBytes(res.usage.usedBytes)} 사용`}>
            <span style={{ width: `${usedPct.toFixed(1)}%` }} />
          </div>
        </div>

        {tab === "reference" ? (
          <nav className="ds-lib-chips" aria-label="레퍼런스 종류">
            <Link href={href({ kind: undefined, page: undefined })} aria-current={!refKind ? "page" : undefined}>전체</Link>
            {REF_KIND_OPTIONS.map((k) => (
              <Link key={k.key} href={href({ kind: k.key, page: undefined })} aria-current={refKind === k.key ? "page" : undefined}>{k.label}</Link>
            ))}
          </nav>
        ) : null}

        <nav className="ds-lib-chips ds-lib-formats" aria-label="파일 형식">
          <Link href={href({ fmt: undefined, page: undefined })} aria-current={!format ? "page" : undefined}>전체</Link>
          {FORMAT_OPTIONS.map((o) => (
            <Link key={o.key} href={href({ fmt: o.key, page: undefined })} aria-current={format === o.key ? "page" : undefined}>{o.label}</Link>
          ))}
        </nav>

        <form className="ds-lib-tools" role="search" action="/admin/library" method="get">
          {tab !== "all" ? <input type="hidden" name="tab" value={tab} /> : null}
          {refKind ? <input type="hidden" name="kind" value={refKind} /> : null}
          {format ? <input type="hidden" name="fmt" value={format} /> : null}
          {tag ? <input type="hidden" name="tag" value={tag} /> : null}
          {view === "table" ? <input type="hidden" name="view" value="table" /> : null}
          <label className="ds-visually-hidden" htmlFor="lib-q">자료 찾기</label>
          <input id="lib-q" name="q" type="search" defaultValue={q ?? ""} placeholder="제목·설명·태그·파일 이름으로 찾기" />
          <label className="ds-visually-hidden" htmlFor="lib-sort">정렬</label>
          <select id="lib-sort" name="sort" defaultValue={sort}>
            {SORT_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
          <button className="ds-button ds-button--secondary" type="submit">찾기</button>
        </form>

        <div className="ds-lib-bar">
          <p className="ds-lib-result" aria-live="polite">
            {tabLabel} {res.total}개{pages > 1 ? ` · ${res.page}/${pages}쪽` : ""}
            {format ? <> · <Link className="ds-lib-tag-on" href={href({ fmt: undefined, page: undefined })} aria-label={`형식 ${FORMAT_OPTIONS.find((o) => o.key === format)?.label ?? ""} 거르기 풀기`}>{FORMAT_OPTIONS.find((o) => o.key === format)?.label} <span aria-hidden="true">×</span></Link></> : null}
            {tag ? <> · <Link className="ds-lib-tag-on" href={href({ tag: undefined, page: undefined })} aria-label={`태그 #${tag} 거르기 풀기`}>#{tag} <span aria-hidden="true">×</span></Link></> : null}
          </p>
          <nav className="ds-lib-view" aria-label="보기 방식">
            <Link href={href({ view: undefined })} aria-current={view === "grid" ? "page" : undefined}>카드</Link>
            <Link href={href({ view: "table" })} aria-current={view === "table" ? "page" : undefined}>표</Link>
          </nav>
        </div>

        {res.items.length === 0 ? (
          <div className="ds-lib-empty">
            {filtered ? (
              <><p>조건에 맞는 자료가 없습니다.</p><Link className="ds-text-link" href={href({ kind: undefined, fmt: undefined, tag: undefined, q: undefined, page: undefined })}>거르기 모두 풀기</Link></>
            ) : tab === "trash" ? (
              <p>휴지통이 비어 있습니다.</p>
            ) : (
              <><p>아직 올린 파일이 없습니다.</p><Link className="ds-button ds-button--primary" href="/admin/library/upload">파일 올리기</Link></>
            )}
          </div>
        ) : view === "table" ? (
          <LibraryTable items={res.items} tagHref={(t) => href({ tag: t, page: undefined })} />
        ) : (
          <ul className="ds-lib-grid">
            {res.items.map((item) => <LibraryCard key={item.id} item={item} tagHref={(t) => href({ tag: t, page: undefined })} />)}
          </ul>
        )}

        {pages > 1 ? (
          <nav className="ds-lib-pages" aria-label="쪽 이동">
            {res.page > 1 ? <Link href={href({ page: String(res.page - 1) })}>← 앞쪽</Link> : <span aria-hidden="true" />}
            <span>{res.page} / {pages}쪽</span>
            {res.page < pages ? <Link href={href({ page: String(res.page + 1) })}>뒤쪽 →</Link> : <span aria-hidden="true" />}
          </nav>
        ) : null}

        {tab === "trash" && res.items.length > 0 ? <p className="ds-lib-note">휴지통 자료는 30일이 지나면 저절로 지워지고, 그때까지 사용량에 들어갑니다.</p> : null}
      </div>
    </PageMain>
  );
}
