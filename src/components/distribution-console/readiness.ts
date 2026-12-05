/**
 * 콘텐츠 배포 화면의 채널 목록·안내 사실 모음. 값은 현재 코드와 배정 명세에서만 가져온다.
 * - '실행 방식'·'기능 준비도' 표(미검증 상태)는 12-06 주인님 지시로 화면에서 뺐다("실제 동작하는것 아니면 필요없는 기능이야 삭제해").
 *   서버 lib/distribution의 CHANNEL_MODES·PUBLISH_MODES·unverifiedCapabilities는 그대로다.
 * - live gate: DB 함수 distribution_live_gate()는 false로 정의됨, migration은 DB 미적용
 * 연결·계정·작업·통계 수치는 만들지 않는다. 실제 데이터 연결은 후속 작업이다.
 */
import type { Channel } from "@/lib/distribution/types";

/** distribution_live_gate()가 false이고 live 어댑터는 UnconnectedAdapter다. UI에서 열지 않는다. */
export const LIVE_GATE_OPEN = false;

/** 운영 저장소(M1/M2) 조회 경로가 없다. 연결 전에는 모든 목록·상세가 '미연결' 상태다. */
export const DATA_SOURCE_CONNECTED = false;

/**
 * 콘텐츠 배포 화면이 다루는 채널. Instagram은 뺐다(주인님 12-06 "인스타그램 방식 연동은 사용안하니 삭제처리해줘", 인스타는 자동화 > 인스타 키트가 맡음).
 * 서버 채널 목록(lib/distribution/types CHANNELS)도 blog·threads로 좁혀지지만(Backend BE-DIST-INSTA-DEADCODE), 화면 순서·이름표는 이 지역 목록으로 따로 둔다.
 */
export const CHANNELS = ["blog", "threads"] as const satisfies readonly Channel[];
export type ConsoleChannel = (typeof CHANNELS)[number];

export function isChannel(value: string): value is ConsoleChannel {
  return (CHANNELS as readonly string[]).includes(value);
}

export type ChannelInfo = {
  label: string;
  /** 방식 요약 배지 */
  methodTag: string;
  /** 채널 초안 구성 우선순위 */
  focus: string;
  summary: string;
  /** 현재 막혀 있는 이유 */
  blocked: string;
};

export const CHANNEL_INFO: { readonly [C in ConsoleChannel]: ChannelInfo } = {
  blog: {
    label: "Blog",
    methodTag: "수동 게시 + 증거",
    focus: "제목과 본문을 나눠 준비합니다.",
    summary:
      "승인된 초안으로 수동 게시 작업을 만들고, 사람이 네이버 블로그에 직접(또는 확장 입력기로 입력 후) 게시한 뒤 게시 증거를 기록합니다. 자동 게시(live)는 제공하지 않습니다.",
    blocked: "자동 게시는 제공하지 않습니다. 실제 게시는 사람이 하고, 게시 증거로 확인합니다.",
  },
  threads: {
    label: "Threads",
    methodTag: "계정 연결 · 모의 실행 · 지금 발행",
    focus: "텍스트 초안부터 준비합니다.",
    summary: "공식 Threads 로그인으로 계정을 연결하고, 승인된 초안으로 모의 실행 작업을 만들 수 있습니다. 연결됨은 게시 가능을 뜻하지 않습니다.",
    blocked:
      "예약 자동 게시는 없습니다. 실제 게시는 승인된 초안을 원고 화면의 ‘지금 발행’으로 보낼 때만 일어나며, 게시 스위치·서버 설정·계정 연결 정보가 모두 준비돼야 합니다. 모의 실행은 자동으로 돌지 않으며, 관리자가 작업 상세에서 직접 실행할 수 있습니다(외부 게시 없음).",
  },
};

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** URL 경로의 ID 형식 확인(표시 전 방어). 존재 여부는 조회 연결 전이라 판단하지 않는다. */
export function isWellFormedId(value: string): boolean {
  return ID_PATTERN.test(value);
}
