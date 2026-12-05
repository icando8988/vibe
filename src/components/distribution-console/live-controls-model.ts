/**
 * 게시 스위치 화면 판정 — 순수, 시험 대상. 화면 /admin/distribution/controls(주인님 12-01 전용 화면 결정).
 * 상태는 Backend getPublishSwitchBoard(계약 BE-PUBLISH-SWITCH-BOARD-CONTRACT 7d787f21, diff 2825f7bb).
 * - 행이 없거나 읽기에 실패하면 '꺼짐'으로 짐작하지 않고 '확인 불가'.
 * - 화면 글에서 'gate'는 쓰지 않고 '실제 게시'로 통일(Design msg_ca28b7ce5d20, Claude-master msg_923064880219).
 */
import type { HeldCount, PublishSwitchBoard } from "@/server/distribution/runtime-controls-board";
import type { RuntimeControlScope } from "@/server/distribution/runtime-controls";

/** 화면 순서: 전체 → Threads → 블로그. Instagram 칸은 화면에서 뺐다(주인님 12-06, 서버 스위치 값은 그대로). */
export const SCOPE_ORDER: readonly RuntimeControlScope[] = ["global", "threads", "blog"];

export const SCOPE_TEXT: Record<RuntimeControlScope, { label: string; note: string }> = {
  global: { label: "전체 게시", note: "모든 채널의 실제 게시를 함께 막거나 엽니다. 채널 스위치와 함께 켜져야 게시됩니다." },
  threads: { label: "Threads", note: "전체 게시와 함께 켜져 있고 서버 설정과 계정 연결 정보가 준비돼야 Threads에 게시됩니다." },
  instagram: { label: "Instagram", note: "실제 게시 기능이 아직 없어 켜도 게시되지 않습니다." },
  blog: { label: "블로그", note: "블로그는 직접 게시만 합니다. 켜고 꺼도 게시에는 영향이 없고 바꾼 기록만 남습니다." },
};

/**
 * 바꾸기 양식 글: 켜기와 끄기의 결과 안내를 확인 칸 옆에 둔다(Claude-master msg_ea4ca4211bae·msg_8bbc5c4a516b, Design msg_6e16986510f8).
 * 정기 실행 예약이 없어 기다리던 작업은 저절로 게시되지 않고 '지금 발행'을 누를 때 처리된다(Backend msg_f05c29349667).
 * 게시 기반에는 멈춘 작업 풀기(D2-b)가 없어, 꺼진 동안 멈춘 작업은 다시 켜도 저절로 풀리지 않는다(취소 뒤 새로 발행).
 */
const ON_TEXT: Record<RuntimeControlScope, string> = {
  global: "켜면 함께 켜진 채널에서 지금 발행으로 실제 게시할 수 있습니다. 꺼진 동안 멈춘 작업은 새로 발행해야 합니다.",
  threads: "켜면 지금 발행으로 Threads에 실제 게시할 수 있습니다(전체 게시도 켜져 있고 서버 설정과 계정 연결 정보가 준비됐을 때). 꺼진 동안 멈춘 작업은 새로 발행해야 합니다.",
  instagram: "켜도 지금은 실제 게시가 일어나지 않습니다. 바꾼 기록만 남습니다.",
  blog: "켜고 꺼도 게시에는 영향이 없고 바꾼 기록만 남습니다.",
};
const OFF_TEXT: Record<RuntimeControlScope, string> = {
  global: "끄면 새 게시와 기다리던 작업이 멈춥니다. 다시 켠 뒤 멈춘 작업은 새로 발행해야 합니다. 이미 게시된 글은 그대로입니다.",
  threads: "끄면 새 게시와 기다리던 작업이 멈춥니다. 다시 켠 뒤 멈춘 작업은 새로 발행해야 합니다. 이미 게시된 글은 그대로입니다.",
  instagram: "꺼도 지금은 게시에 영향이 없습니다. 바꾼 기록만 남습니다.",
  blog: "켜고 꺼도 게시에는 영향이 없고 바꾼 기록만 남습니다.",
};
export function toggleText(scope: RuntimeControlScope, on: boolean): { button: string; confirm: string; next: "on" | "off" } {
  const label = SCOPE_TEXT[scope].label;
  return on ? { button: `${label} 끄기`, confirm: OFF_TEXT[scope], next: "off" } : { button: `${label} 켜기`, confirm: ON_TEXT[scope], next: "on" };
}

/** 저장 뒤 안내: changed=0이면 같은 상태 재요청이라 바뀐 것이 없다. */
export function savedBody(changed: unknown): string | null {
  return changed === "0" ? "이미 같은 상태라 바뀐 것이 없습니다." : null;
}

/** 위 줄 '실제 게시' 상태: Threads 실제 열림 값 그대로(읽기 실패·null은 확인 불가). */
export function liveStatusOf(board: PublishSwitchBoard): "open" | "closed" | "unknown" {
  if (board.status !== "ok" || board.threads.open === null) return "unknown";
  return board.threads.open ? "open" : "closed";
}

/** 멈춘 작업 수 글. null은 확인 불가, more면 '100건 이상'. */
export function heldText(h: HeldCount): string {
  if (!h) return "확인 불가";
  return h.more ? `${h.count}건 이상` : `${h.count}건`;
}

export const THREADS_OPEN_CONDITION = "Threads 실제 게시는 서버 설정, 전체 게시 스위치, Threads 스위치가 모두 켜져 있고 계정 연결 정보가 준비돼야 열립니다.";
export const HELD_NOTE = "멈춘 작업은 스위치를 다시 켜도 저절로 풀리지 않습니다. 작업 화면에서 취소한 뒤 새로 발행해 주세요.";
