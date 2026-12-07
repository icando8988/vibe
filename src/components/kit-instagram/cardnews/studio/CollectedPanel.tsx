"use client";

// 📥 수집 콘텐츠 불러오기(주인님 지시 2026-12-07, 원본 사이트 v1.86 기획 화면 동작 참고)
// 회원 본인이 「게시글 주제 수집」에서 모은 글 목록 → 고르면 핵심 주제를 채운다(기존 입력이 있으면 먼저 확인).
// 본문은 저장하지 않고, 문구 단계에서 id만 보내 서버가 본인 글의 본문을 읽어 문구 AI에 넘긴다.
// 선택 취소를 누르면 불러오기 전 입력으로 되돌린다. 목록 글자는 글자로만 넣는다(HTML로 넣지 않음).
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { useStudio } from "./ProjectProvider";
import { BTN_GHOST, ErrorNote } from "./ui";
import { collectedDateLabel, topicFromCollected, type CollectedItem } from "@/server/kit-instagram/lib/cardnews/collected";

export const COLLECTED_ENDPOINT = "/api/automation/instagram/cardnews/collected";
const CANDIDATES_PAGE = "/admin/automation/instagram/candidates";

type LoadResult = { items: CollectedItem[] } | { error: string };

async function fetchCollected(): Promise<LoadResult> {
  try {
    const res = await fetch(COLLECTED_ENDPOINT, { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { error: data.error || "수집한 글을 불러오지 못했습니다." };
    return { items: Array.isArray(data.items) ? data.items : [] };
  } catch {
    return { error: "네트워크 오류로 불러오지 못했습니다. 잠시 뒤 다시 시도해주세요." };
  }
}

export function CollectedPanel() {
  const { project, update } = useStudio();
  const [items, setItems] = useState<CollectedItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 불러오기 전 핵심 주제(선택 취소 때 되돌릴 값). 이 화면을 떠나면 사라진다.
  const [before, setBefore] = useState<string | null>(null);
  const selectedId = project.collected?.id ?? null;

  // 받아 오기만 하고 화면 상태는 결과를 받은 뒤에 바꾼다(처음 열 때 효과 안에서 바로 상태를 바꾸지 않음)
  const apply = useCallback((r: LoadResult) => {
    if ("items" in r) {
      setItems(r.items);
      setError(null);
    } else setError(r.error);
    setLoading(false);
  }, []);

  useEffect(() => {
    let alive = true;
    void fetchCollected().then((r) => {
      if (alive) apply(r);
    });
    return () => {
      alive = false;
    };
  }, [apply]);

  const refresh = () => {
    setLoading(true);
    void fetchCollected().then(apply);
  };

  const choose = (item: CollectedItem) => {
    const next = topicFromCollected(item);
    const current = project.plan.topic.trim();
    if (current && current !== next && !window.confirm("핵심 주제에 이미 쓴 글이 있습니다. 고른 수집 글 제목으로 바꿀까요?")) return;
    if (before === null) setBefore(project.plan.topic);
    update((d) => ({ ...d, collected: { id: item.id, title: item.title }, plan: { ...d.plan, topic: next } }));
  };

  // 되돌릴 값이 없으면(다시 연 프로젝트 등) 지금 주제는 그대로 두고 선택 표시만 뺀다
  const cancel = () => {
    update((d) => {
      const rest = { ...d };
      delete rest.collected;
      return before === null ? rest : { ...rest, plan: { ...d.plan, topic: before } };
    });
    setBefore(null);
  };

  return (
    <div className="space-y-3 rounded-2xl border border-cyan-500/40 bg-[#111827] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-slate-100">📥 내 수집 콘텐츠 불러오기</h3>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
            <ShieldCheck className="h-3 w-3" aria-hidden /> 내 자료만
          </span>
        </div>
        <button type="button" onClick={refresh} disabled={loading} className={BTN_GHOST}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} 새로고침
        </button>
      </div>
      <p className="text-xs text-slate-400">
        「게시글 주제 수집」에서 모은 내 글만 보입니다. 하나를 고르면 핵심 주제에 제목이 들어가고, 문구를 쓸 때 그 글의 본문도 AI에 함께 넘깁니다. 이미 쓴 주제가 있으면 바꾸기 전에 물어보고, 선택 취소를 누르면 원래 쓴 주제로 돌아갑니다.
      </p>

      {error && <ErrorNote message={error} />}

      {items && items.length === 0 && !error && (
        <p className="rounded-xl border border-dashed border-[#262c3d] p-4 text-center text-xs text-slate-400">
          아직 수집한 글이 없습니다.{" "}
          <Link href={CANDIDATES_PAGE} className="font-bold text-cyan-300 underline">
            게시글 주제 수집
          </Link>
          에서 먼저 글을 모아 주세요.
        </p>
      )}

      {items && items.length > 0 && (
        <ul className="max-h-72 space-y-2 overflow-y-auto pr-1" aria-label="내 수집 글 목록">
          {items.map((it) => {
            const on = it.id === selectedId;
            return (
              <li key={it.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => choose(it)}
                  className={`w-full rounded-xl border px-3 py-2.5 text-left transition-colors ${on ? "border-purple-400 bg-purple-500/15" : "border-[#262c3d] bg-[#161922] hover:bg-[#1e2230]"}`}
                >
                  <span className="flex items-center gap-1.5 text-sm font-bold text-slate-100">
                    {on && <Check className="h-4 w-4 shrink-0 text-purple-300" aria-hidden />}
                    <span className="min-w-0 break-words">{it.title}</span>
                  </span>
                  <span className="mt-0.5 block break-words text-[11px] text-slate-400">
                    {[it.source, collectedDateLabel(it.createdAt), it.summary].filter(Boolean).join(" · ")}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {selectedId && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
          <span className="min-w-0 break-words">고른 글: {project.collected?.title}</span>
          <button type="button" onClick={cancel} className={BTN_GHOST}>
            선택 취소
          </button>
        </div>
      )}
    </div>
  );
}
