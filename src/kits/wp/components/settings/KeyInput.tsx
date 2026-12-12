"use client";

// 앱 안 키 입력 칸(독립 운영 전용) — 저장된 키 값은 보이지 않고 새 값으로 바꾸거나 지울 수만 있다.
import { useActionState } from "react";
import { saveKeyAction, deleteKeyAction, type KeyActionState } from "@/kits/wp/lib/actions/keys";

export function KeyInput({ provider, registered, deletable = registered }: { provider: string; registered: boolean; deletable?: boolean }) {
  const [saved, save, saving] = useActionState<KeyActionState, FormData>(saveKeyAction, {});
  const [removed, remove, removing] = useActionState<KeyActionState, FormData>(deleteKeyAction, {});
  const msg = saved.error ?? removed.error ?? saved.ok ?? removed.ok;
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <form action={save} className="flex min-w-0 flex-1 gap-2">
        <input type="hidden" name="provider" value={provider} />
        <input
          name="api_key"
          type="password"
          autoComplete="off"
          required
          placeholder={registered ? "새 키로 바꾸려면 붙여 넣기" : "키 붙여 넣기"}
          className="min-w-0 flex-1 rounded-lg border border-[color:var(--border)] bg-white px-3 py-1.5 text-sm"
        />
        <button type="submit" disabled={saving} className="lp-btn text-xs">{saving ? "저장 중…" : "저장"}</button>
      </form>
      {deletable && (
        <form action={remove}>
          <input type="hidden" name="provider" value={provider} />
          <button type="submit" disabled={removing} className="lp-btn-ghost text-xs">{removing ? "지우는 중…" : "지우기"}</button>
        </form>
      )}
      {msg && <span className={`text-xs font-bold ${saved.error || removed.error ? "text-red-600" : "text-emerald-700"}`}>{msg}</span>}
    </div>
  );
}
