/**
 * 쓰레드 자동화 T1(글감 수집) 화면 판정 — 순수, 시험 대상.
 * 계약: BE-THREADS-AUTOMATION-CONTRACT-20261203-CC-BACKEND-01.md 3절·5절, 화면 대응: DESIGN-THREADS-KIT-SCREEN-MAP 1·2절.
 * 키트(BUYLIFE, 주인님 소유) '게시글 주제 수집' 화면의 순서를 사이트 부품으로 옮긴다. 키 입력 칸은 두지 않는다.
 */
import type { Fact } from "@/app/admin/distribution/dashboard-model";

/** 서버 getThreadsAutomationStatus()의 ok 갈래 중 화면이 쓰는 준비 상태(계약 3절). */
export type ThreadsReadiness = { openaiKey: boolean; generationEnabled: boolean; threadsConnected: boolean };

export const COLLECT_LIMITS = Object.freeze({ urlMax: 2048, countMin: 1, countMax: 10, countDefault: 5, categoryMax: 50 });

export const SOURCE_TYPES = [
  { value: "url", label: "웹 페이지 주소", help: "기사·블로그 글 목록이 있는 https 주소" },
  { value: "rss", label: "RSS 주소", help: "공개 RSS·Atom 피드의 https 주소" },
] as const;

export type ReadinessLine = { key: keyof ThreadsReadiness; label: string; fact: Fact; fixHref: string | null };

const KEYS_HREF = "/admin/distribution/connections#key-openai-api-key";
const THREADS_HREF = "/admin/distribution/connections/threads";

/**
 * 준비 상태 줄(Design 사양 1-1 글·모양). 글감 수집 자체는 AI 없이도 된다(꺼져 있으면 제목과 링크로 후보).
 * Threads 계정은 수집에는 필요 없고 다음 단계(지금 발행)에 필요하다는 것을 글로 밝힌다.
 */
export function readinessLines(r: ThreadsReadiness): ReadinessLine[] {
  return [
    {
      key: "openaiKey",
      label: "OpenAI API 키",
      fact: r.openaiKey ? { tone: "value", text: "등록됨" } : { tone: "waiting", text: "미등록(AI 정리 없이 제목과 링크로 수집)" },
      fixHref: r.openaiKey ? null : KEYS_HREF,
    },
    {
      key: "generationEnabled",
      label: "AI 정리",
      fact: r.generationEnabled ? { tone: "value", text: "켜짐" } : { tone: "waiting", text: "꺼짐(비용이 드는 호출은 주인님 확인 뒤 켬)" },
      fixHref: null,
    },
    {
      key: "threadsConnected",
      label: "Threads 계정",
      fact: r.threadsConnected ? { tone: "value", text: "연결됨" } : { tone: "waiting", text: "연결 전(글감 수집에는 필요 없음, 발행 단계에 필요)" },
      fixHref: r.threadsConnected ? null : THREADS_HREF,
    },
  ];
}

export const COLLECT_NOTICE_CODES = [
  "collect_done",
  "collect_invalid",
  "collect_blocked",
  "collect_fetch_failed",
  "collect_empty",
  "collect_ai_off",
  "collect_denied",
  "collect_failed",
] as const;
export type CollectNoticeCode = (typeof COLLECT_NOTICE_CODES)[number];

export type CollectNotice = { tone: "info" | "warning" | "error"; title: string; text: string };

/** 0~10 정수 글자만 숫자로 받는다(그 밖은 null). */
function smallCount(raw: unknown): number | null {
  return typeof raw === "string" && /^(?:[0-9]|10)$/.test(raw) ? Number(raw) : null;
}

/**
 * 수집 결과 안내. 주소의 notice는 허용 목록, count(새로 만든 수)·dup(이미 있던 수)은 0~10 숫자만 받는다(임의 문자열 렌더 없음).
 * Backend msg_b9b1d59ea76c: collect_done이면 &count=&dup=이 붙는다.
 */
export function collectNotice(rawNotice: unknown, rawCount: unknown, rawDup?: unknown): CollectNotice | null {
  if (typeof rawNotice !== "string" || !(COLLECT_NOTICE_CODES as readonly string[]).includes(rawNotice)) return null;
  const code = rawNotice as CollectNoticeCode;
  switch (code) {
    case "collect_done": {
      const n = smallCount(rawCount);
      const d = smallCount(rawDup);
      const made = n === null ? "새 글감을 아래 목록에 넣었습니다." : n === 0 ? "새로 넣은 글감은 없습니다." : `새 글감 ${n}건을 아래 목록에 넣었습니다.`;
      const skipped = d ? ` 이미 모은 출처 ${d}건은 건너뛰었습니다.` : "";
      return { tone: "info", title: "글감을 모았습니다", text: made + skipped };
    }
    case "collect_invalid":
      return { tone: "error", title: "입력값을 확인해 주세요", text: "https 주소(2048자 이하), 개수 1~10, 카테고리 50자 이하로 넣어 주세요." };
    case "collect_blocked":
      return { tone: "error", title: "이 주소는 가져올 수 없습니다", text: "내부·사설 주소나 로그인이 필요한 주소는 안전을 위해 막습니다. 공개된 https 주소를 넣어 주세요." };
    case "collect_fetch_failed":
      return { tone: "error", title: "주소를 열지 못했습니다", text: "응답이 없거나 너무 크거나 HTML·RSS가 아닙니다. 주소를 확인하고 잠시 뒤 다시 시도하세요." };
    case "collect_empty":
      return { tone: "warning", title: "새 글감이 없습니다", text: "글 목록을 찾지 못했거나 모두 이미 모은 글입니다." };
    case "collect_ai_off":
      return { tone: "info", title: "AI 정리 없이 모았습니다", text: "AI 정리가 꺼져 있어 기사 제목과 링크로 글감을 만들었습니다." };
    case "collect_denied":
      return { tone: "error", title: "권한이 없습니다", text: "승인된 관리자만 글감을 모을 수 있습니다. 로그인 상태를 확인하세요." };
    case "collect_failed":
      return { tone: "error", title: "처리하지 못했습니다", text: "서버가 요청을 처리하지 못했습니다. 잠시 뒤 다시 시도하세요." };
  }
}

/** 글감 상태 글(색 없이 글로 구별). */
export const TOPIC_STATUS_TEXT = Object.freeze({ new: "새 글감", selected: "고름", converted: "원고로 바꿈", dismissed: "뺌" } as const);

/** 출처 링크는 https 주소일 때만 링크로 보인다(그 밖은 글로만). 서버 화면에서 쓰는 순수 함수. */
export function httpsHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}
