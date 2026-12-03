/**
 * 대시보드 상태 판정(DIST-DASHBOARD, Design DESIGN-DIST-DASHBOARD-PROFILE-SPEC 1-1·3절). 순수 함수 — 시험 대상.
 * 네 상태를 글로 나눈다: value(실제 값) / waiting(연결 대기) / error(오류) / none(해당 없음).
 * 모르면 0을 쓰지 않는다: 저장소 연결 전은 "연결 전", 읽기 실패는 "조회 실패"·"확인 실패".
 * 비밀값(토큰·키)은 받지도 보이지도 않는다. 연결 목록의 상태·시각만 쓴다.
 */
import type { ReadOutcome } from "@/server/distribution/read";
import type { ConnectionListOutcome } from "@/server/distribution/connections/service";
import type { ListOutcome as TokenListOutcome } from "@/server/distribution/blog/token-service";

export type FactTone = "value" | "waiting" | "error" | "none";
export type Fact = { tone: FactTone; text: string };

export type ChannelCard = {
  channel: "threads" | "instagram" | "blog";
  menu: string;
  href: string;
  setupHref: string;
  /** 필요한 연결이 갖춰졌는가(카드 링크를 "자동화 열기"로 할지). 실제 게시 가능과는 다르다. */
  ready: boolean;
  connection: Fact;
  automation: Fact;
  lastChecked: Fact;
};

const BASE = "/admin/distribution/connections";
const kst = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });

/** 수치 카드 값. ok일 때만 숫자(0 포함), 저장소 연결 전·구조 준비 전은 "연결 전", 실패는 "조회 실패". */
export function metricValue(outcome: ReadOutcome<unknown>, count: () => number): Fact {
  if (outcome.status === "ok") return { tone: "value", text: `${count()}건` };
  if (outcome.status === "not_configured" || outcome.status === "schema_missing") return { tone: "waiting", text: "연결 전" };
  return { tone: "error", text: "조회 실패" };
}

function lastFact(times: Array<string | null | undefined>): Fact {
  const valid = times.filter((t): t is string => typeof t === "string" && Number.isFinite(Date.parse(t))).sort();
  const last = valid.at(-1);
  return last ? { tone: "value", text: `${kst.format(new Date(last))} KST` } : { tone: "none", text: "확인 기록 없음" };
}

function pending(needs: string[]): Fact {
  return { tone: "waiting", text: needs.length ? `준비 중(필요한 것: ${needs.join(", ")})` : "준비 중" };
}

function accountCard(listed: ConnectionListOutcome, channel: "threads" | "instagram", gateOpen: boolean): ChannelCard {
  const name = channel === "threads" ? "Threads" : "Instagram";
  const base = { channel, menu: channel === "threads" ? "쓰레드 자동화" : "인스타 자동화", href: `${BASE}/${channel}`, setupHref: `${BASE}/${channel}` };
  const gateNeed = gateOpen ? [] : ["실제 게시 허용"];
  if (listed.status !== "ok") {
    const connection: Fact = listed.status === "not_ready" ? { tone: "waiting", text: "연결 전" } : { tone: "error", text: "확인 실패" };
    return { ...base, ready: false, connection, automation: pending([`${name} 계정 연결`, ...gateNeed]), lastChecked: { tone: "none", text: "확인 기록 없음" } };
  }
  const rows = listed.connections.filter((c) => c.channel === channel && c.status !== "revoked");
  const usable = rows.filter((c) => c.status === "connected" && !c.expired);
  const lastChecked = lastFact(rows.map((c) => c.updatedAt));
  if (!rows.length) return { ...base, ready: false, connection: { tone: "waiting", text: "연결 전" }, automation: pending([`${name} 계정 연결`, ...gateNeed]), lastChecked };
  if (!usable.length) {
    const reauth = rows.some((c) => c.status === "reauth_required");
    return { ...base, ready: false, connection: { tone: "error", text: reauth ? "재인증 필요" : "만료" }, automation: pending([`${name} 계정 재연결`, ...gateNeed]), lastChecked };
  }
  const connection: Fact = { tone: "value", text: usable.length > 1 ? `연결됨 ${usable.length}개` : "연결됨" };
  return { ...base, ready: true, connection, automation: gateOpen ? { tone: "value", text: "쓸 수 있음" } : pending(gateNeed), lastChecked };
}

function blogCard(listed: TokenListOutcome): ChannelCard {
  const base = { channel: "blog" as const, menu: "블로그 자동화", href: `${BASE}/blog-extension`, setupHref: `${BASE}/blog-extension` };
  const connection: Fact = { tone: "none", text: "연결 대상 아님" };
  if (listed.status !== "ok") {
    const automation: Fact = listed.status === "not_ready" ? pending(["확장 인증 토큰"]) : { tone: "error", text: "확인 실패" };
    return { ...base, ready: false, connection, automation, lastChecked: { tone: "none", text: "확인 기록 없음" } };
  }
  const active = listed.tokens.filter((t) => t.state === "active");
  const lastChecked = lastFact(active.map((t) => t.lastUsedAt));
  // 블로그는 확장 입력 뒤 사람이 직접 발행한다. 사용 중인 확장 토큰이 있으면 그 흐름은 쓸 수 있다.
  if (!active.length) return { ...base, ready: false, connection, automation: pending(["확장 인증 토큰"]), lastChecked };
  return { ...base, ready: true, connection, automation: { tone: "value", text: "쓸 수 있음(확장 입력 뒤 직접 발행)" }, lastChecked };
}

export function buildChannelCards(connections: ConnectionListOutcome, tokens: TokenListOutcome, gateOpen: boolean): ChannelCard[] {
  return [accountCard(connections, "threads", gateOpen), accountCard(connections, "instagram", gateOpen), blogCard(tokens)];
}

/**
 * API 등록 화면 플랫폼 카드의 '계정' 칸(Design 사양 4-3). 해제되지 않은 연결의 계정 이름(@handle 등, 비밀값 아님)만 보인다.
 * 읽기 실패는 0이나 "없음"으로 보이지 않는다.
 */
export function accountNames(listed: ConnectionListOutcome, channel: "threads" | "instagram"): Fact {
  if (listed.status !== "ok") return listed.status === "not_ready" ? { tone: "waiting", text: "연결 전" } : { tone: "error", text: "확인 실패" };
  const rows = listed.connections.filter((c) => c.channel === channel && c.status !== "revoked");
  if (!rows.length) return { tone: "none", text: "없음" };
  return { tone: "value", text: rows.map((c) => c.accountLabel?.trim() || "이름 없는 계정").join(", ") };
}
