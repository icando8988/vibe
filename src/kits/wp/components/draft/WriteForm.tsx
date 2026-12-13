"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DRAFT_MODELS, DEFAULT_DRAFT_MODEL, LENGTHS } from "@/kits/wp/lib/draft/models";
import type { BlogViralCandidate } from "@/kits/wp/lib/collector/types";
import SourceEvidence from "@/kits/wp/components/collector/SourceEvidence";
import { KEYS_URL, KEYS_LABEL } from "@/kits/wp/lib/deployment";

export function WriteForm({ hasKey, connected, sourceId = null }: { hasKey: boolean; connected: { wordpress: boolean; blogger: boolean }; sourceId?: string | null }) {
  const router = useRouter();
  // 글 수집에서 고른 글감 — 주제·키워드를 채우고, 생성 요청에 source_id를 넣는다(서버가 소유자·만료를 다시 확인)
  const [source, setSource] = useState<BlogViralCandidate | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [topic, setTopic] = useState("");
  const [keywords, setKeywords] = useState("");
  const [refUrls, setRefUrls] = useState("");
  const [memo, setMemo] = useState("");
  const [platform, setPlatform] = useState<"wordpress" | "blogger">(connected.wordpress || !connected.blogger ? "wordpress" : "blogger");
  const [language, setLanguage] = useState<"ko" | "en">("ko");
  const [length, setLength] = useState<keyof typeof LENGTHS>("normal");
  const [model, setModel] = useState<string>(DEFAULT_DRAFT_MODEL);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; needKey?: boolean } | null>(null);

  useEffect(() => {
    if (!sourceId) return;
    let live = true;
    fetch(`/api/automation/wp/collector/materials?id=${encodeURIComponent(sourceId)}`, { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, data: await res.json().catch(() => ({})) }))
      .then(({ ok, data }) => {
        if (!live) return;
        if (!ok || !data.candidate) { setSourceError(data.error || "글감을 불러오지 못했습니다."); return; }
        const c = data.candidate as BlogViralCandidate;
        setSource(c);
        setTopic(c.title.slice(0, 200));
        setKeywords((c.keywords || []).slice(0, 8).join(", "));
        if (c.angle) setMemo((m) => m || `관점: ${c.angle}`.slice(0, 1000));
      })
      .catch(() => { if (live) setSourceError("글감을 불러오지 못했습니다."); });
    return () => { live = false; };
  }, [sourceId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    const res = await fetch("/api/automation/wp/posts/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic, keywords, refUrls: refUrls.split(/\s+/).filter(Boolean), memo, platform, language, length, model, ...(source ? { source_id: source.id } : {}) }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) {
      setBusy(false);
      setError({ text: data.error ?? "원고를 만들지 못했습니다. 잠시 뒤 다시 시도해 주세요.", needKey: data.code === "need_key" });
      return;
    }
    router.push(`/admin/automation/wp/posts/${data.id}${data.skippedReferences?.length ? "?skipped=1" : ""}`);
  }

  const field = "mt-1 w-full rounded-xl border-2 border-[color:var(--border)] bg-[color:var(--surface-soft)] px-3 py-2.5 text-sm outline-none focus:border-[color:var(--wp)]";
  const label = "block text-xs font-extrabold text-[color:var(--muted)]";
  const chip = (on: boolean) => `rounded-xl border-2 px-3 py-2 text-sm font-bold ${on ? "border-[color:var(--launch)] bg-green-50" : "border-[color:var(--border)] bg-white"}`;

  return (
    <form onSubmit={submit} className="grid gap-5 lg:grid-cols-[1fr_360px]">
      <div className="lp-card space-y-4">
        {sourceId && (source ? (
          <div className="rounded-xl border-2 border-green-200 bg-green-50 px-3 py-2.5 text-sm">
            <p className="font-bold text-green-900">🧲 글 수집 글감으로 만듭니다 — 수집 원문이 사실 근거로 들어갑니다.</p>
            <p className="mt-1 text-xs text-green-900">원고를 만들면 이 글감은 「사용 완료」로 바뀝니다. <button type="button" className="font-bold underline" onClick={() => setSource(null)}>글감 없이 만들기</button></p>
            <SourceEvidence source={source.source} />
          </div>
        ) : sourceError ? (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">⚠️ {sourceError} <Link href="/admin/automation/wp/collector" className="wp-inline-link font-bold">글 수집으로 가기</Link></p>
        ) : <p className="text-xs text-[color:var(--muted)]">글감을 불러오는 중…</p>)}
        {!hasKey && (
          <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">🔑 원고를 만들려면 본인 Anthropic(Claude) API 키가 필요합니다. <a href={KEYS_URL} target="_blank" rel="noreferrer" className="wp-inline-link font-bold">{KEYS_LABEL}</a>에서 한 번만 넣어 주세요.</p>
        )}
        <label className={label}>주제 *
          <input className={field} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="예: 초보자를 위한 겨울 캠핑 장비 준비" maxLength={200} required />
        </label>
        <label className={label}>검색 키워드(쉼표로 구분, 최대 8개)
          <input className={field} value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="겨울 캠핑, 캠핑 장비, 동계 캠핑 준비물" />
        </label>
        <label className={label}>참고 주소(선택, 최대 3개 · 줄바꿈으로 구분)
          <textarea className={`${field} h-20`} value={refUrls} onChange={(e) => setRefUrls(e.target.value)} placeholder="https://..." />
        </label>
        <label className={label}>내 메모(선택 · 꼭 넣을 관점·경험)
          <textarea className={`${field} h-24`} value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={1000} placeholder="예: 작년 12월 강원도에서 직접 써 본 난로 이야기를 넣어 주세요." />
        </label>
      </div>

      <div className="lp-card space-y-4">
        <div>
          <p className={label}>어느 블로그용인가요</p>
          <div className="mt-1 flex gap-2">
            <button type="button" className={chip(platform === "wordpress")} onClick={() => setPlatform("wordpress")}>🅦 워드프레스{connected.wordpress ? "" : " (연결 전)"}</button>
            <button type="button" className={chip(platform === "blogger")} onClick={() => setPlatform("blogger")}>🅑 구글 블로그{connected.blogger ? "" : " (연결 전)"}</button>
          </div>
          {!connected.wordpress && platform === "wordpress" && <p>워드프레스 연결이 필요합니다. <Link className="wp-inline-link" href="/admin/publish/settings">발행 허브에서 연결</Link></p>}
          {!connected.blogger && platform === "blogger" && <p>구글 블로그 연결이 필요합니다. <Link className="wp-inline-link" href="/admin/automation/wp/connect">블로그 연결에서 연결</Link></p>}
        </div>
        <div>
          <p className={label}>글 언어</p>
          <div className="mt-1 flex gap-2">
            <button type="button" className={chip(language === "ko")} onClick={() => setLanguage("ko")}>한국어</button>
            <button type="button" className={chip(language === "en")} onClick={() => setLanguage("en")}>English</button>
          </div>
        </div>
        <label className={label}>분량
          <select className={field} value={length} onChange={(e) => setLength(e.target.value as keyof typeof LENGTHS)}>
            {Object.entries(LENGTHS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        <label className={label}>원고 AI(본인 키 사용)
          <select className={field} value={model} onChange={(e) => setModel(e.target.value)}>
            {DRAFT_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          <span className="mt-1 block font-normal">{DRAFT_MODELS.find((m) => m.id === model)?.note}</span>
        </label>
        <button type="submit" disabled={busy || !hasKey} className="lp-btn w-full disabled:opacity-50">{busy ? "원고 만드는 중… (1~3분)" : "✍️ 원고 만들기"}</button>
        {busy && <p className="text-xs text-[color:var(--muted)]">창을 닫지 마세요. 끝나면 편집 화면으로 넘어갑니다. 다시 누르지 않아도 됩니다.</p>}
        {error && (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">⚠️ {error.text}
            {error.needKey && <> <a href={KEYS_URL} target="_blank" rel="noreferrer" className="wp-inline-link">키 등록하러 가기</a></>}
          </p>
        )}
      </div>
    </form>
  );
}
