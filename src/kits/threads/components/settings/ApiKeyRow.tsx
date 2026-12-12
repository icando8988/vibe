"use client";

import { useActionState, useId, useState } from "react";
import type { ApiKeyProvider } from "@/kits/threads/types/database.types";
import type { SettingsKey } from "@/kits/threads/lib/apiKeys";
import { deleteApiKeyAction, saveApiKeyAction, type SaveApiKeyState } from "@/kits/threads/lib/actions/settings";

const STATE_LABEL: Record<SettingsKey["state"], string> = {
  registered: "등록됨", server_env: "서버 설정 사용 중", mine: "내 키 등록됨", shared: "공용 키 사용 중(내 키를 넣으면 내 키 우선)", missing: "미등록", unknown: "확인 불가",
};
const BUTTON = "min-h-11 rounded-md border border-neutral-600 bg-neutral-800 px-3 text-xs font-semibold text-neutral-100 hover:bg-neutral-700 disabled:opacity-50";

export function ApiKeyRow({ provider, label, item, writable }: {
  provider: ApiKeyProvider;
  label: string;
  item: SettingsKey;
  writable: boolean;
}) {
  const inputId = useId();
  const [editing, setEditing] = useState<"edit" | "delete" | null>(null);
  const [result, submit, pending] = useActionState(async (_previous: SaveApiKeyState, data: FormData) => {
    const deleting = data.get("intent") === "delete";
    const next = await (deleting ? deleteApiKeyAction : saveApiKeyAction)({}, data);
    if (next.success) setEditing(null);
    return { ...next, notice: deleting ? "삭제했습니다." : "저장했습니다." };
  }, { notice: "" });

  return (
    <div data-provider={provider} className="rounded-md border border-neutral-700 bg-neutral-900/60 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-white">{label}</p>
          <p className="mt-0.5 text-xs text-neutral-400">
            {item.maskedValue && <><code>{item.maskedValue}</code>{" · "}</>}{STATE_LABEL[item.state]}
          </p>
        </div>
        {writable && item.state !== "missing" && editing === null && (
          <div className="flex gap-1.5">
            <button type="button" className={BUTTON} onClick={() => setEditing("edit")} aria-label={`${label} 수정`}>수정</button>
            {(item.state === "registered" || item.state === "mine") && (
              <button type="button" className={`${BUTTON} text-red-300`} onClick={() => setEditing("delete")} aria-label={`${label} 삭제`}>삭제</button>
            )}
          </div>
        )}
      </div>
      {writable && (editing === "edit" || item.state === "missing") && (
        <form action={submit} className="mt-2 flex flex-wrap gap-2">
          <input type="hidden" name="provider" value={provider} />
          <label htmlFor={inputId} className="sr-only">{label} 입력</label>
          <input id={inputId} name="apiKey" type="password" required maxLength={512} autoComplete="off" autoCapitalize="off" spellCheck={false}
            placeholder={`${label} 입력`} className="min-h-11 min-w-0 flex-1 rounded-md border border-neutral-600 bg-neutral-950 px-3 text-sm text-neutral-100 placeholder:text-neutral-400" />
          <button className={BUTTON} type="submit" disabled={pending}>저장</button>
          {editing === "edit" && <button className={BUTTON} type="button" disabled={pending} onClick={() => setEditing(null)}>취소</button>}
        </form>
      )}
      {writable && editing === "delete" && (
        <form action={submit} className="mt-2 space-y-2">
          <input type="hidden" name="provider" value={provider} />
          <input type="hidden" name="intent" value="delete" />
          <input type="hidden" name="confirm" value="yes" />
          <p className="text-xs text-neutral-300">이 키를 사용하는 다른 자동화 화면에도 삭제가 반영됩니다.</p>
          <div className="flex gap-2">
            <button className="min-h-11 rounded-md bg-red-700 px-3 text-xs font-semibold text-white disabled:opacity-50" type="submit" disabled={pending}>삭제 확인</button>
            <button className={BUTTON} type="button" disabled={pending} onClick={() => setEditing(null)}>취소</button>
          </div>
        </form>
      )}
      {result.error ? <p className="mt-2 text-xs text-red-400" role="alert">{result.error}</p>
        : result.success && <p className="mt-2 text-xs text-emerald-400" role="status">{result.notice}</p>}
    </div>
  );
}
