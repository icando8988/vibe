"use client";

import { useState } from "react";
import { setScheduledPublishingMode } from "@/kits/threads/lib/actions/scheduler";
import { IS_STANDALONE } from "@/kits/threads/lib/deployment";

// 예약 발행 실행 방식 선택(v1.19, 2026-10-19 주인님 지시 — 기준: threads-affiliate-poster SchedulerModePicker). 운영 전용이라 기본값은 Vercel. 지침: 루트 docs/SCHEDULER_POLICY.md
type Mode = "vercel" | "cronjob";

export function SchedulerModePicker({ initialMode, platformAvailable, hasKey }: { initialMode: Mode; platformAvailable: boolean; hasKey: boolean }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function choose(next: Mode) {
    if (next === mode || busy) return;
    setBusy(true);
    setMessage("");
    const result = await setScheduledPublishingMode(next);
    setBusy(false);
    if (!result.ok) { setMessage(result.error); return; }
    setMode(next);
    setMessage(next === "vercel" ? (IS_STANDALONE ? "Vercel 예약 호출로 바꿨습니다." : "AIMaster 기본(Vercel)으로 바꿨습니다.") + " 예약만 하면 자동으로 발행됩니다." : "사이트 기본 cron-job.org 방식으로 바꿨습니다. 예약하면 회원별 작업이 자동으로 켜집니다.");
  }

  const option = (value: Mode, title: string, desc: string, disabled: boolean) => {
    const selected = mode === value;
    return <button type="button" role="radio" aria-checked={selected} disabled={disabled || busy} onClick={() => void choose(value)}
      className={`w-full rounded-xl border-2 p-3 text-left transition ${selected ? "border-amber-500 bg-amber-500/10" : "border-neutral-700 bg-neutral-900/60 hover:border-neutral-500"} disabled:cursor-not-allowed disabled:opacity-50`}>
      <span className="flex items-center gap-2 text-sm font-bold text-white"><span className={`inline-block h-3.5 w-3.5 rounded-full border-2 ${selected ? "border-amber-500 bg-amber-500" : "border-neutral-500"}`} />{title}</span>
      <span className="mt-1 block text-xs text-neutral-400">{desc}</span>
    </button>;
  };

  return <div className="mb-4">
    <p className="mb-2 text-xs font-semibold text-neutral-200">실행 방식 선택</p>
    <div role="radiogroup" className="grid gap-2 sm:grid-cols-2">
      {option("cronjob", "내 cron-job.org", hasKey ? "관리자가 연결한 cron-job.org가 1분마다 확인합니다. 예약 시 회원별 작업이 켜지고, 예약이 없으면 자동으로 멈춥니다." : "관리자가 cron-job.org를 연결하면 예약 발행을 사용할 수 있습니다.", !hasKey && mode !== "cronjob")}
      {option("vercel", IS_STANDALONE ? "관리자 선택: Vercel 예약 호출" : "AIMaster 기본 (Vercel) · 기본값", platformAvailable ? "예약만 하면 사이트의 Vercel 예약 호출이 확인해 발행합니다." : "사이트 Vercel 예약 호출은 기본 꺼짐입니다. 사이트 기본 cron-job.org를 사용하세요.", !platformAvailable && mode !== "vercel")}
    </div>
    {message && <p className="mt-2 text-xs text-neutral-300" role="status">{message}</p>}
  </div>;
}
