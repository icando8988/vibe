"use client";

import { useActionState, useState } from "react";
import { deleteApiKeyAction, saveApiKeyAction, type SaveApiKeyState } from "@/server/kit-instagram/lib/actions/settings";

// 12-12 계정별 키: 원본 키트 ApiKeyRow의 입력·수정·삭제 칸(내 계정 키 저장소, 암호화)으로 되살림.
// 값·앞뒤 글자는 화면에 내려보내지 않는다(등록 여부만).
export function MemberKeyForm({ provider, label, mine, shared }: {
  provider: string;
  label: string;
  /** 내 계정에 키가 있음 */
  mine: boolean;
  /** 내 키는 없고 공용 키(관리자 등록·서버 설정)를 쓰는 중 */
  shared: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [state, submit, pending] = useActionState(async (_prev: SaveApiKeyState, data: FormData) => {
    const next = await (data.get("intent") === "delete" ? deleteApiKeyAction : saveApiKeyAction)({}, data);
    if (next.success) setEditing(false);
    return next;
  }, {});
  const showForm = !mine || editing;

  return (
    <div className="space-y-1.5 pt-1">
      {mine && !editing && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-mono text-xs text-emerald-400 font-semibold bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 rounded-lg inline-block">
            ● 내 키 등록됨 · 안전하게 보관 중
          </p>
          <button type="button" onClick={() => setEditing(true)} aria-label={`${label} 수정`}
            className="px-2 py-1 max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px] max-sm:px-3 text-xs font-semibold text-sky-400 hover:text-sky-300 hover:bg-sky-500/10 rounded-md transition-colors">
            수정
          </button>
          <form action={submit}>
            <input type="hidden" name="provider" value={provider} />
            <input type="hidden" name="intent" value="delete" />
            <button type="submit" disabled={pending} aria-label={`${label} 삭제`}
              className="px-2 py-1 max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px] max-sm:px-3 text-xs font-semibold text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 rounded-md transition-colors disabled:opacity-50">
              삭제
            </button>
          </form>
        </div>
      )}
      {!mine && (
        <p className="text-xs text-slate-400">
          {shared ? "공용 키 사용 중 · 내 키를 넣으면 내 키를 먼저 씁니다." : "아직 등록되지 않았습니다."}
        </p>
      )}
      {showForm && (
        <form action={submit} className="flex flex-wrap gap-2">
          <input type="hidden" name="provider" value={provider} />
          <label className="sr-only" htmlFor={`member-key-${provider}`}>{label} 입력</label>
          <input id={`member-key-${provider}`} name="apiKey" type="password" required maxLength={512}
            autoComplete="off" autoCapitalize="off" spellCheck={false}
            placeholder={mine ? "새 키 입력" : "API 키 입력"}
            className="min-h-11 min-w-0 flex-1 basis-[220px] rounded-xl border border-[#262c3d] bg-[#161922] px-3 text-sm text-slate-100 placeholder:text-slate-500" />
          <button type="submit" disabled={pending}
            className="min-h-11 px-4 py-2 btn-3d-primary text-xs font-bold rounded-xl transition-all disabled:opacity-50 cursor-pointer">
            {pending ? "저장 중..." : "💾 저장"}
          </button>
          {mine && (
            <button type="button" onClick={() => setEditing(false)}
              className="min-h-11 px-3 text-xs font-semibold text-slate-400 hover:text-slate-200 rounded-xl">
              취소
            </button>
          )}
        </form>
      )}
      {state.error && <p role="alert" className="text-xs text-rose-400">{state.error}</p>}
      {state.success && <p role="status" className="text-xs text-emerald-400">{state.notice}</p>}
    </div>
  );
}
