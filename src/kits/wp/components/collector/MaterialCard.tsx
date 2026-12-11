"use client";
// 바뀐 점: 「홈판형으로 바로 쓰기」(네이버 전용)는 빼고 「✍️ 이 글감으로 원고 만들기」 → /write?source=<id>.
//          보관은 「일괄 삭제에서 보호」이며 30일 자동 정리는 그대로임을 정확히 표시(원본의 「영구 보호」 문구는 실제 동작과 달라 고침).
import Link from "next/link";
import { useState } from "react";
import { Archive, CheckCircle2, ExternalLink, PenLine, RotateCcw, Trash2, TrendingUp } from "lucide-react";
import type { BlogViralCandidate, CollectorCategory } from "@/kits/wp/lib/collector/types";
import { METHOD_LABEL } from "@/kits/wp/lib/collector/types";
import { daysLeft } from "@/kits/wp/lib/collector/sourceBundle";
import SourceEvidence from "./SourceEvidence";

type Props = {
  item: BlogViralCandidate;
  categories: CollectorCategory[];
  checked: boolean;
  busy: boolean;
  onToggleCheck: () => void;
  onMove: (category: string) => void;
  onToggleStatus: () => void;
  onToggleArchive: () => void;
  onDelete: () => void;
  onSaveEdit: (title: string, content: string) => Promise<boolean>;
};

export function MaterialCard({ item, categories, checked, busy, onToggleCheck, onMove, onToggleStatus, onToggleArchive, onDelete, onSaveEdit }: Props) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(item.title);
  const [content, setContent] = useState(item.content);
  const left = daysLeft(item.source?.expiresAt);
  const btn = "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors";

  return (
    <div className={`rounded-2xl border-2 p-4 sm:p-5 ${item.status === "ready" ? "border-[color:var(--border)] bg-white" : "border-[color:var(--border)] bg-[color:var(--surface-soft)]"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <input type="checkbox" aria-label="글감 선택" className="h-4 w-4 accent-[#16a34a]" checked={checked} disabled={busy} onChange={onToggleCheck} />
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">{METHOD_LABEL[item.method] ?? "🌐 웹 페이지"}</span>
          <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-900">
            📁 {item.category}
            <select value="" disabled={busy} onChange={(e) => onMove(e.target.value)} className="ml-0.5 cursor-pointer border-l border-blue-300 bg-transparent pl-1.5 text-[10px] font-bold text-blue-700 focus:outline-none" title="다른 분류로 변경" aria-label="분류 변경">
              <option value="" disabled>변경 ▼</option>
              {categories.map((cat) => <option key={cat.id} value={cat.name}>{cat.name}</option>)}
            </select>
          </span>
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${item.status === "used" ? "border-sky-200 bg-sky-50 text-sky-700" : "border-green-200 bg-green-50 text-green-700"}`}>
            {item.status === "used" ? "사용 완료" : "사용 가능"}
          </span>
          {item.is_archived && (
            <span className="inline-flex items-center gap-1 rounded-full border border-green-300 bg-green-50 px-2 py-0.5 text-[10px] font-bold text-green-800" title="일괄 삭제에서 제외됩니다. 30일 자동 정리는 그대로입니다.">
              <Archive size={10} /> 보관(일괄 삭제 보호)
            </span>
          )}
          {left !== null && (
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${left <= 7 ? "border-red-200 bg-red-50 text-red-700" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
              {left === 0 ? "오늘 자동 정리 예정" : `${left}일 후 자동 정리`}
            </span>
          )}
          <span className="text-[11px] text-[color:var(--muted)]">{new Date(item.created_at).toLocaleDateString("ko-KR")}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" disabled={busy} onClick={() => { setEditing(!editing); setTitle(item.title); setContent(item.content); }} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-blue-700" title={editing ? "편집 취소" : "제목·요약 수정"} aria-label="제목·요약 수정"><PenLine size={15} /></button>
          <button type="button" disabled={busy} onClick={onDelete} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600" title="글감 삭제" aria-label="글감 삭제"><Trash2 size={15} /></button>
        </div>
      </div>

      {editing ? (
        <div className="mt-3 space-y-2.5 rounded-xl border-2 border-blue-200 bg-blue-50/40 p-3.5">
          <label className="block text-[11px] font-bold text-slate-600">글감 제목
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-bold focus:border-blue-600 focus:outline-none" />
          </label>
          <label className="block text-[11px] font-bold text-slate-600">요약·다룰 사실
            <textarea rows={3} value={content} onChange={(e) => setContent(e.target.value)} maxLength={6000} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-blue-600 focus:outline-none" />
          </label>
          <div className="flex justify-end gap-1.5">
            <button type="button" onClick={() => setEditing(false)} className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold">취소</button>
            <button type="button" disabled={busy || !title.trim()} onClick={async () => { if (await onSaveEdit(title.trim(), content.trim())) setEditing(false); }} className="rounded-lg bg-blue-700 px-3 py-1 text-xs font-bold text-white disabled:opacity-50">저장하기</button>
          </div>
        </div>
      ) : (
        <>
          <h3 className="mt-2.5 break-words text-base font-black leading-snug">{item.title}</h3>
          {item.angle && (
            <p className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-amber-200/60 bg-amber-50/70 px-2.5 py-1 text-xs text-amber-900">
              <TrendingUp size={13} className="mt-0.5 shrink-0" /><span><b>관점:</b> {item.angle}</span>
            </p>
          )}
          <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">{item.content}</p>
        </>
      )}

      {item.keywords?.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {item.keywords.map((kw, idx) => <span key={idx} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">#{kw}</span>)}
        </div>
      )}

      <div className="mt-2.5 flex min-w-0 items-center gap-1 text-xs text-[color:var(--muted)]">
        <span className="shrink-0">출처:</span>
        {item.source_input.startsWith("http") ? (
          <a href={item.source_input} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-0.5 text-[color:var(--wp)] hover:underline">
            <span className="truncate">{item.source_input}</span><ExternalLink size={11} className="shrink-0" />
          </a>
        ) : <span className="truncate">{item.source_input}</span>}
      </div>

      <SourceEvidence source={item.source} />

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[color:var(--border)] pt-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {item.status === "used" ? (
            <button type="button" disabled={busy} onClick={onToggleStatus} className={`${btn} border border-sky-300 bg-sky-50 text-sky-700 hover:bg-sky-100`}><RotateCcw size={13} /> 사용 가능으로 복원</button>
          ) : (
            <button type="button" disabled={busy} onClick={onToggleStatus} className={`${btn} bg-sky-700 text-white hover:bg-sky-800`}><CheckCircle2 size={13} /> 사용 완료 표시</button>
          )}
          {item.is_archived ? (
            <button type="button" disabled={busy} onClick={onToggleArchive} className={`${btn} border border-green-300 bg-green-50 text-green-800 hover:bg-green-100`}><RotateCcw size={13} /> 보관 해제</button>
          ) : (
            <button type="button" disabled={busy} onClick={onToggleArchive} className={`${btn} bg-green-700 text-white hover:bg-green-800`} title="일괄 삭제에서 제외합니다"><Archive size={13} /> 보관</button>
          )}
        </div>
        <Link href={`/admin/automation/wp/write?source=${item.id}`} className="lp-btn text-sm">✍️ 이 글감으로 원고 만들기</Link>
      </div>
    </div>
  );
}
