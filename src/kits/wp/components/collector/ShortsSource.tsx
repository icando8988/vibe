"use client";
// 검색은 회원 본인 YouTube Data API 키, 「글감 추출」 정리는 본인 Claude 키 1회.
import { useMemo, useState } from "react";
import { Play, Search, Sparkles } from "lucide-react";
import type { ShortVideo, ShortsOrder } from "@/kits/wp/lib/collector/types";

const GRADE_TONE: Record<string, string> = {
  초대박: "bg-rose-600 text-white",
  대박: "bg-orange-700 text-white",
  떡상: "bg-amber-400 text-amber-950 font-bold",
  양호: "bg-emerald-100 text-emerald-800",
  보통: "bg-neutral-100 text-neutral-600",
  판정불가: "bg-neutral-100 text-neutral-400",
};

function formatNumber(num: number | null): string {
  if (num === null) return "비공개";
  if (num >= 100_000_000) return `${(num / 100_000_000).toFixed(1)}억`;
  if (num >= 10_000) return `${(num / 10_000).toFixed(1)}만`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}천`;
  return num.toLocaleString();
}

function isoDay(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const iso = d.toISOString();
  return iso.slice(0, iso.indexOf("T"));
}

type Props = {
  busy: boolean;
  search: (body: Record<string, unknown>) => Promise<ShortVideo[] | null>;
  analyze: (video: ShortVideo) => Promise<boolean>;
};

export function ShortsSource({ busy, search, analyze }: Props) {
  const [query, setQuery] = useState("");
  const [dateFrom, setDateFrom] = useState(() => isoDay(-30));
  const [dateTo, setDateTo] = useState(() => isoDay(0));
  const [order, setOrder] = useState<ShortsOrder>("viewCount");
  const [minViews, setMinViews] = useState("");
  const [maxSubs, setMaxSubs] = useState("");
  const [list, setList] = useState<ShortVideo[]>([]);
  const [searching, setSearching] = useState(false);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const minV = minViews ? Number(minViews) : null;
    const maxS = maxSubs ? Number(maxSubs) : null;
    return list.filter((v) => (minV === null || v.views >= minV) && (maxS === null || (v.subs !== null && v.subs <= maxS)));
  }, [list, minViews, maxSubs]);

  const field = "min-w-0 rounded-xl border-2 border-[color:var(--border)] bg-[color:var(--surface-soft)] px-3 py-2 text-sm outline-none focus:border-[color:var(--wp)]";

  return (
    <div className="space-y-4">
      <p className="text-xs leading-relaxed text-[color:var(--muted)]">검색어로 최근 조회수가 크게 오른 쇼츠를 찾고, 시선을 끈 포인트와 시청자 반응(설명·댓글)을 분석해 블로그 글감으로 바꿉니다. 본인 YouTube Data API v3 키가 필요합니다(무료 할당량, 검색 1번 약 100유닛).</p>
      <form className="grid grid-cols-1 gap-2 sm:grid-cols-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!query.trim() || searching) return;
        setSearching(true);
        const videos = await search({ action: "shorts_search", query: query.trim(), dateFrom, dateTo, order });
        if (videos) setList(videos);
        setSearching(false);
      }}>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="검색어 (예: 살림 꿀팁, 재테크, 캠핑)" className={`${field} sm:col-span-2`} aria-label="쇼츠 검색어" />
        <select value={order} onChange={(e) => setOrder(e.target.value as ShortsOrder)} className={field} aria-label="정렬">
          <option value="viewCount">조회수 높은 순</option>
          <option value="relevance">관련도 순</option>
          <option value="date">최신 순</option>
        </select>
        <button type="submit" disabled={searching || busy || !query.trim()} className="lp-btn text-sm disabled:opacity-50"><Search size={15} className="mr-1 inline" />{searching ? "검색 중…" : "쇼츠 검색"}</button>
        <label className="text-[11px] font-bold text-[color:var(--muted)]">시작일<input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={`${field} mt-1 w-full`} /></label>
        <label className="text-[11px] font-bold text-[color:var(--muted)]">종료일<input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className={`${field} mt-1 w-full`} /></label>
        <label className="text-[11px] font-bold text-[color:var(--muted)]">최소 조회수<input inputMode="numeric" value={minViews} onChange={(e) => setMinViews(e.target.value.replace(/\D/g, ""))} placeholder="예: 100000" className={`${field} mt-1 w-full`} /></label>
        <label className="text-[11px] font-bold text-[color:var(--muted)]">최대 구독자<input inputMode="numeric" value={maxSubs} onChange={(e) => setMaxSubs(e.target.value.replace(/\D/g, ""))} placeholder="예: 50000" className={`${field} mt-1 w-full`} /></label>
      </form>

      {list.length > 0 && (
        <div className="border-t border-[color:var(--border)] pt-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-black">쇼츠 검색 결과 <span className="text-green-700">({filtered.length}건)</span></h3>
            <span className="text-xs text-[color:var(--muted)]">등급 = 조회수 ÷ 구독자</span>
          </div>
          <div className="grid max-h-[460px] grid-cols-1 gap-3 overflow-y-auto pr-1 md:grid-cols-2">
            {filtered.map((video) => (
              <div key={video.id} className="flex gap-3 rounded-xl border-2 border-[color:var(--border)] bg-[color:var(--surface-soft)] p-3">
                <div className="relative h-32 w-24 shrink-0 overflow-hidden rounded-lg bg-slate-200">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {video.thumbnail && <img src={video.thumbnail} alt={video.title} className="h-full w-full object-cover" />}
                  <span className={`absolute left-1 top-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${GRADE_TONE[video.grade] || "bg-neutral-800 text-white"}`}>{video.grade}</span>
                </div>
                <div className="flex min-w-0 flex-1 flex-col justify-between">
                  <div>
                    <p className="line-clamp-2 text-xs font-bold leading-tight">{video.title}</p>
                    <p className="mt-1 truncate text-[11px] text-[color:var(--muted)]">{video.channelName} • {video.publishedAt.slice(0, 10)}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
                      <span className="rounded bg-slate-200/70 px-1.5 py-0.5 font-medium">👁️ {formatNumber(video.views)}</span>
                      <span className="rounded bg-slate-200/70 px-1.5 py-0.5 font-medium">👥 {formatNumber(video.subs)}</span>
                      {video.vsRatio && <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">{video.vsRatio.toFixed(1)}배</span>}
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center gap-2">
                    <a href={`https://www.youtube.com/shorts/${video.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-[11px] text-[color:var(--muted)] hover:text-black"><Play size={10} /> 보기</a>
                    <button type="button" disabled={analyzingId !== null || busy} onClick={async () => { setAnalyzingId(video.id); await analyze(video); setAnalyzingId(null); }} className="inline-flex items-center gap-1 rounded-lg bg-green-700 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-green-800 disabled:opacity-50">
                      <Sparkles size={12} />{analyzingId === video.id ? "분석 중…" : "글감 추출"}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
