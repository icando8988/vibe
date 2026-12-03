/**
 * 쓰레드 '지금 발행' 칸 판정 — 순수, 시험 대상. Backend 계약 BE-THREADS-AUTOMATION-CONTRACT 6절, 서버 publish-core.
 * - 결과는 ?notice= 허용 목록과 ?job=(uuid)만 받는다(본문·주소·토큰은 주소창에 없음).
 * - 게시가 꺼져 있으면 단추 대신 '게시 꺼짐' 안내와 이유(Claude-master msg_cb1ec7819336).
 * - 같은 원고에 진행 중·확인 중·실패·게시된 작업이 있으면 단추를 숨기고 작업 화면으로 안내(서버 block, canPublish).
 * 문구: Design msg_5b1b9ad3ed0a 반영.
 */
import type { PublishBlock, PublishNotice, PublishOff, ThreadsPublishState } from "@/server/distribution/automation/threads/publish-core";

export type { ThreadsPublishState };

export const PUBLISH_OFF_REASON_TEXT: Record<PublishOff, string> = {
  app_switch: "서버 설정(배포 환경)에서 Threads 게시가 꺼져 있습니다.",
  global_switch: "관리자 게시 스위치에서 전체 게시가 꺼져 있습니다.",
  threads_switch: "관리자 게시 스위치에서 Threads 게시가 꺼져 있습니다.",
  storage: "Threads 계정 연결 정보를 아직 불러올 수 없습니다.",
};

export const PUBLISH_PAUSED_NOTE = "게시가 꺼진 동안 멈춘 작업은 작업 화면에서 취소한 뒤 다시 발행해 주세요.";

type Tone = "info" | "warning" | "error";
export const PUBLISH_NOTICES: Record<PublishNotice, { tone: Tone; text: string }> = {
  publish_done: { tone: "info", text: "Threads에 게시했습니다. 게시 주소는 작업 화면에서 확인할 수 있습니다." },
  publish_queued: { tone: "info", text: "먼저 쌓여 있던 발행 작업을 처리했습니다. 이 글은 대기 중이니 작업 화면에서 결과를 확인해 주세요." },
  publish_already_queued: { tone: "info", text: "이미 게시했거나 진행 중인 작업이 있어 새로 만들지 않았습니다. 작업 화면에서 확인해 주세요." },
  publish_unknown: { tone: "warning", text: "게시됐는지 확인 중입니다. 다시 누르지 말고 작업 화면에서 확인해 주세요." },
  publish_cancelled: { tone: "warning", text: "발행 작업이 취소됐습니다. 다시 발행하려면 지금 발행을 눌러 주세요." },
  publish_failed: { tone: "error", text: "게시하지 못했습니다. 작업 화면에서 실패 사유를 확인해 주세요." },
  publish_off: { tone: "error", text: "지금은 게시가 꺼져 있어 발행하지 않았습니다." },
  publish_not_approved: { tone: "error", text: "승인된 최신 초안만 발행할 수 있습니다. 승인 검토를 먼저 마쳐 주세요." },
  publish_text_invalid: { tone: "error", text: "글이 500자를 넘거나 쓸 수 없는 글자가 있습니다. 초안을 고친 뒤 다시 승인해 주세요." },
  publish_invalid: { tone: "error", text: "“Threads에 실제로 게시합니다” 칸에 체크한 뒤 다시 눌러 주세요." },
  publish_denied: { tone: "error", text: "승인된 관리자만 발행할 수 있습니다." },
  publish_error: { tone: "error", text: "발행을 처리하지 못했습니다. 다시 누르기 전에 작업 화면에서 작업이 생겼는지 확인해 주세요." },
};

export function publishNotice(raw: unknown): { tone: Tone; text: string } | null {
  return typeof raw === "string" && Object.hasOwn(PUBLISH_NOTICES, raw) ? (PUBLISH_NOTICES[raw as PublishNotice] ?? null) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 작업 화면 주소. uuid가 아니면 없음(주소창 값을 그대로 링크에 넣지 않는다). */
export function jobHref(raw: unknown): string | null {
  return typeof raw === "string" && UUID.test(raw) ? `/admin/distribution/jobs/${raw.toLowerCase()}` : null;
}

type ActiveBlock = Exclude<PublishBlock, "off" | null>;
export const PUBLISH_BLOCK_TEXT: Record<ActiveBlock, string> = {
  held: "이 원고의 발행 작업이 멈춰 있습니다. 작업 화면에서 확인해 주세요.",
  in_progress: "이 원고의 발행 작업이 진행 중입니다. 작업 화면에서 결과를 확인해 주세요.",
  unknown: "게시됐는지 확인 중인 작업이 있습니다. 다시 발행하지 말고 작업 화면에서 확인해 주세요.",
  failed: "지난 발행이 실패했습니다. 작업 화면에서 실패 사유를 확인해 주세요.",
  published: "이 원고는 이미 Threads에 게시했습니다.",
};

export type PublishPanelMode = "unknown" | "off" | "blocked" | "not_approved" | "preparing" | "ready";

/** 발행 칸에 무엇을 그릴지. 상태 오류 → 꺼짐 → 기존 작업 → 승인 전 → 서버 없음 → 발행 가능. */
export function publishPanelMode(state: ThreadsPublishState, approved: boolean, hasAction: boolean): PublishPanelMode {
  if (state.status !== "ok") return "unknown";
  if (!state.enabled || state.block === "off") return "off";
  if (state.block !== null || !state.canPublish) return "blocked";
  if (!approved) return "not_approved";
  return hasAction ? "ready" : "preparing";
}

/** 막는 이유 글. block이 비었는데 canPublish=false면 일반 문장. */
export function blockText(block: PublishBlock): string {
  return block && block !== "off" ? PUBLISH_BLOCK_TEXT[block] : "지금은 이 원고를 발행할 수 없습니다. 작업 화면에서 확인해 주세요.";
}

/** 꺼짐 이유 글(알 수 없는 값은 버리고, 같은 이유는 한 번만). 이유가 비어 있으면 일반 문장 하나. */
export function offReasonLines(off: readonly string[]): string[] {
  const lines = [...new Set(off)].filter((r): r is PublishOff => Object.hasOwn(PUBLISH_OFF_REASON_TEXT, r)).map((r) => PUBLISH_OFF_REASON_TEXT[r]);
  return lines.length ? lines : ["게시 스위치가 열려 있지 않습니다."];
}
