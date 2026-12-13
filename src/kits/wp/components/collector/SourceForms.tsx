"use client";
import Link from "next/link";
import { useState } from "react";
import { Globe, Newspaper, Rss, Sparkles, StickyNote } from "lucide-react";
import { MAX_MEMO, MIN_MEMO } from "@/kits/wp/lib/collector/memoSource";
import { NEWS_TOPICS, type NewsRegion, type NewsTopicId } from "@/kits/wp/lib/collector/googleNews";
import { SHARED_NOTE } from "@/kits/wp/lib/deployment";

export type CollectFn = (body: Record<string, unknown>) => Promise<boolean>;
type Common = { collecting: boolean; busy: boolean; collect: CollectFn };

const field = "w-full min-w-0 rounded-xl border-2 border-[color:var(--border)] bg-[color:var(--surface-soft)] px-3 py-2.5 text-sm outline-none focus:border-[color:var(--wp)]";
const runBtn = "lp-btn shrink-0 text-sm disabled:opacity-50";
const hint = "text-xs leading-relaxed text-[color:var(--muted)]";

export function UrlSource({ collecting, busy, collect }: Common) {
  const [url, setUrl] = useState("");
  return (
    <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (url.trim() && await collect({ action: "url", url: url.trim() })) setUrl(""); }}>
      <p className={hint}>기사 1건 주소를 넣으면 그 기사를, 목록 페이지(뉴스 분야·블로그 목록)를 넣으면 기사 최대 5개를 골라 읽은 뒤 워드프레스용 글감 후보로 정리합니다.</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input type="url" required maxLength={2000} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://뉴스사이트/기사 또는 목록 주소" className={field} aria-label="웹 페이지 주소" />
        <button type="submit" disabled={collecting || busy || !url.trim()} className={runBtn}><Globe size={15} className="mr-1 inline" />{collecting ? "읽고 정리하는 중…" : "글감 수집"}</button>
      </div>
      <p className="text-[11px] text-[color:var(--muted)]">※ 공개 웹 페이지만 읽습니다(내부·사설 주소 차단). 정리는 본인 Claude 키로 1번 합니다.</p>
    </form>
  );
}

export function RssSource({ collecting, busy, collect }: Common) {
  const [url, setUrl] = useState("");
  return (
    <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (url.trim()) await collect({ action: "rss", url: url.trim() }); }}>
      <label className="block text-sm font-bold" htmlFor="wba-rss-url">공개 RSS/Atom 피드 주소</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input id="wba-rss-url" type="url" required maxLength={2000} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://사이트/feed 또는 /rss.xml" className={field} />
        <button disabled={collecting || busy || !url.trim()} className={runBtn}><Rss size={15} className="mr-1 inline" />{collecting ? "피드 수집 중…" : "피드 글감 수집"}</button>
      </div>
      <p className={hint}>본문이 있는 공개 항목 최대 5개를 읽고 본인 Claude 키로 정리합니다. 워드프레스 사이트는 대부분 주소 끝에 <code>/feed</code>를 붙이면 피드가 열립니다. 로그인이 필요한 피드는 읽지 않습니다.</p>
    </form>
  );
}

export function NewsSource({ collecting, busy, collect }: Common) {
  const [region, setRegion] = useState<NewsRegion>("ko");
  const [query, setQuery] = useState("");
  const chip = (on: boolean) => `rounded-xl border-2 px-3 py-1.5 text-xs font-bold ${on ? "border-[color:var(--launch)] bg-green-50" : "border-[color:var(--border)] bg-white"}`;
  const run = (topic?: NewsTopicId) => collect({ action: "news", region, ...(topic ? { topic } : { query: query.trim() }) });
  return (
    <div className="space-y-3">
      <p className={hint}>주소 없이 구글 뉴스에서 바로 가져옵니다. 최근 72시간 기사 최대 5건의 제목·언론사·요약으로 글감을 만들고, 기사 사진은 가져오지 않습니다. 무료이며 별도 키가 필요 없습니다(정리만 본인 Claude 키).</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-extrabold text-[color:var(--muted)]">뉴스 지역</span>
        <button type="button" className={chip(region === "ko")} onClick={() => setRegion("ko")}>🇰🇷 국내(한국어)</button>
        <button type="button" className={chip(region === "en")} onClick={() => setRegion("en")}>🌎 해외(English)</button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {NEWS_TOPICS.map((t) => (
          <button key={t.id} type="button" disabled={collecting || busy} onClick={() => run(t.id)} className="inline-flex items-center justify-center gap-1.5 rounded-xl border-2 border-[color:var(--border)] bg-white px-3 py-2 text-xs font-bold hover:border-[color:var(--wp)] disabled:opacity-50">
            <span aria-hidden>{t.icon}</span>{t.label}
          </button>
        ))}
      </div>
      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={async (e) => { e.preventDefault(); if (query.trim()) await run(); }}>
        <input value={query} onChange={(e) => setQuery(e.target.value)} maxLength={100} placeholder="또는 검색어로 찾기 (예: 전기차 보조금, AI 노트북)" className={field} aria-label="뉴스 검색어" />
        <button disabled={collecting || busy || !query.trim()} className={runBtn}><Newspaper size={15} className="mr-1 inline" />{collecting ? "뉴스 정리 중…" : "뉴스 검색"}</button>
      </form>
    </div>
  );
}

export function PerplexitySource({ collecting, busy, collect, ready, modeLabel, sonar, topic, setTopic, onGoSettings }: Common & {
  ready: boolean; modeLabel: string; sonar: boolean; topic: string; setTopic: (v: string) => void; onGoSettings: () => void;
}) {
  return (
    <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (topic.trim()) await collect({ action: "perplexity", topic: topic.trim() }); }}>
      <p className={hint}>{sonar
        ? "관심 주제를 넣으면 Perplexity가 최근 72시간 화제가 된 이슈와 핵심 사실을 실시간 웹 검색으로 요약하고, 본인 Claude 키로 글감 후보 최대 4건을 기획합니다."
        : "관심 주제를 넣으면 고른 검색 방식으로 자료를 모아 글감 후보를 최대 4건 기획합니다."}</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={200} placeholder={`예: ${new Date().getFullYear()} 청년 지원금 정책, 겨울 캠핑 장비 트렌드`} className={field} aria-label="화제 검색 주제" />
        <button type="submit" disabled={collecting || busy || !topic.trim() || !ready} className={runBtn}><Sparkles size={15} className="mr-1 inline" />{collecting ? "검색·기획 중…" : sonar ? "72h 화제 검색" : "화제 검색"}</button>
      </div>
      <p className="text-[11px] text-[color:var(--muted)]">※ 본인 Perplexity API 키(pplx-…)가 필요합니다(유료, 회원님 키로 청구).{SHARED_NOTE && ` ${SHARED_NOTE}에 등록한 키를 그대로 씁니다.`}</p>
      {modeLabel && (
        <p className="text-xs text-[color:var(--muted)]">검색 방식: {modeLabel} · <Link href="/admin/automation/wp/settings" onClick={onGoSettings} className="wp-inline-link font-bold text-[color:var(--wp)]">설정에서 변경</Link></p>
      )}
    </form>
  );
}

export function MemoSource({ collecting, busy, collect, onError }: Common & { onError: (text: string | null) => void }) {
  const [memo, setMemo] = useState("");
  async function readFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/\.(txt|md|markdown|text)$/i.test(file.name) || file.size > 1024 * 1024) { onError("1MB 이하 텍스트 파일(.txt·.md)만 불러올 수 있습니다."); return; }
    const text = (await file.text()).replace(/\r\n?/g, "\n").trim();
    setMemo(text.slice(0, MAX_MEMO));
    onError(text.length > MAX_MEMO ? `파일이 길어 앞 ${MAX_MEMO.toLocaleString()}자만 불러왔습니다.` : null);
  }
  return (
    <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (memo.trim().length >= MIN_MEMO && await collect({ action: "memo", memo })) setMemo(""); }}>
      <label className="block text-sm font-bold" htmlFor="wba-memo">아이디어 메모·초안·강의 노트</label>
      <textarea id="wba-memo" rows={8} maxLength={MAX_MEMO} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="쓰고 싶은 내용, 직접 겪은 일, 정리해 둔 자료를 자유롭게 적어 주세요." className={field} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[color:var(--muted)]">
        <label className="cursor-pointer rounded-xl bg-slate-100 px-3 py-1.5 font-bold text-slate-700 hover:bg-slate-200">
          <StickyNote size={13} className="mr-1 inline" />텍스트 파일 불러오기(.txt·.md)
          <input type="file" accept=".txt,.md,.markdown,.text,text/plain,text/markdown" onChange={readFile} className="hidden" />
        </label>
        <span>{memo.length.toLocaleString()} / {MAX_MEMO.toLocaleString()}자</span>
      </div>
      <p className={hint}>본인 Claude 키로 메모를 글감 후보 최대 4개로 정리합니다. 이 글감으로 원고를 만들면 메모 원문이 사실 근거로 들어갑니다. 파일은 이 브라우저에서 글자만 읽고 서버에 올리지 않습니다.</p>
      <button disabled={collecting || busy || memo.trim().length < MIN_MEMO} className={runBtn}>{collecting ? "글감 만드는 중…" : "메모로 글감 만들기"}</button>
    </form>
  );
}
