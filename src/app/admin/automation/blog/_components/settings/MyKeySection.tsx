"use client";

import { useActionState, useCallback, useEffect, useState } from "react";
import {
  deleteMyKeyAction, getMyKeyStates, saveMyKeyAction,
  type MyKeyActionState, type MyKeyProvider, type MyKeyState,
} from "@/app/admin/automation/blog/_utils/myKeys";

// 12-12 계정별 키: 블로그 키트 설정 화면에서 내 AI 키를 등록·수정·삭제(내 계정 저장소, 암호화).
// 내 키가 없으면 공용 키를 쓴다. 값·앞 글자는 내려받지 않는다.
const LABELS: Record<MyKeyProvider, string> = {
  openai_api_key: "OpenAI",
  anthropic_api_key: "Anthropic Claude",
  gemini_api_key: "Google Gemini",
  perplexity_api_key: "Perplexity (글감 수집)",
  youtube_api_key: "YouTube Data API (쇼츠 검색·분석)",
  pexels_api_key: "Pexels (무료 사진)",
  apify_api_key: "Apify",
};
const STATE_TEXT: Record<MyKeyState["state"], string> = {
  mine: "내 키 등록됨",
  shared: "공용 키 사용 중 · 내 키를 넣으면 내 키를 먼저 씁니다",
  missing: "미등록",
};
const BUTTON = "max-sm:min-h-[44px] rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 disabled:opacity-50";

function MyKeyRow({ item, onDone }: { item: MyKeyState; onDone: () => void }) {
  const [editing, setEditing] = useState(false);
  const [result, submit, pending] = useActionState(async (_prev: MyKeyActionState, data: FormData) => {
    const next = await (data.get("intent") === "delete" ? deleteMyKeyAction : saveMyKeyAction)({}, data);
    if (next.success) { setEditing(false); onDone(); }
    return next;
  }, {});
  const label = LABELS[item.provider];
  const showForm = item.state !== "mine" || editing;

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-zinc-900">{label}</p>
          <p className={`text-xs ${item.state === "mine" ? "text-emerald-700" : "text-zinc-500"}`}>{STATE_TEXT[item.state]}</p>
        </div>
        {item.state === "mine" && !editing && (
          <div className="flex gap-1.5">
            <button type="button" className={BUTTON} onClick={() => setEditing(true)} aria-label={`${label} 수정`}>수정</button>
            <form action={submit}>
              <input type="hidden" name="provider" value={item.provider} />
              <input type="hidden" name="intent" value="delete" />
              <button type="submit" className={`${BUTTON} text-red-700`} disabled={pending} aria-label={`${label} 삭제`}>삭제</button>
            </form>
          </div>
        )}
      </div>
      {showForm && (
        <form action={submit} className="mt-2 flex flex-wrap gap-2">
          <input type="hidden" name="provider" value={item.provider} />
          <label className="sr-only" htmlFor={`my-key-${item.provider}`}>{label} 입력</label>
          <input id={`my-key-${item.provider}`} name="apiKey" type="password" required maxLength={512}
            autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder={item.state === "mine" ? "새 키 입력" : "API 키 입력"}
            className="min-h-11 min-w-0 flex-1 basis-[220px] rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900 placeholder:text-zinc-400" />
          <button type="submit" disabled={pending}
            className="min-h-11 rounded-lg bg-zinc-900 px-4 text-sm font-semibold text-white disabled:opacity-50">
            {pending ? "저장 중..." : "저장"}
          </button>
          {item.state === "mine" && <button type="button" className={`${BUTTON} min-h-11`} onClick={() => setEditing(false)}>취소</button>}
        </form>
      )}
      {result.error && <p role="alert" className="mt-1.5 text-xs text-red-700">{result.error}</p>}
      {result.success && <p role="status" className="mt-1.5 text-xs text-emerald-700">{result.notice}</p>}
    </div>
  );
}

export function MyKeySection() {
  const [states, setStates] = useState<MyKeyState[] | null | "unavailable">(null);
  const load = useCallback(() => {
    getMyKeyStates().then((r) => setStates(r.ok ? r.keys : "unavailable")).catch(() => setStates("unavailable"));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (states === null) return <p className="text-xs text-zinc-500">키 상태를 불러오는 중…</p>;
  if (states === "unavailable") return <p className="text-xs text-zinc-500">지금은 내 키를 불러올 수 없습니다. 아래 공용 키 설정을 이용해 주세요.</p>;
  return (
    <div className="space-y-2">
      {states.map((item) => <MyKeyRow key={item.provider} item={item} onDone={load} />)}
    </div>
  );
}
