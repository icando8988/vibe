/**
 * DIST-DASHBOARD 상태 판정(Design DESIGN-DIST-DASHBOARD-PROFILE-SPEC 1-1·3절): 모르면 0을 쓰지 않고, 비밀값을 다루지 않는다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { accountNames, buildChannelCards, metricValue } from "@/app/admin/distribution/dashboard-model";
import type { ConnectionListOutcome } from "@/server/distribution/connections/service";
import type { ConnectionDto } from "@/server/distribution/connections/types";
import type { ListOutcome, TokenSummary } from "@/server/distribution/blog/token-service";

const conn = (over: Partial<ConnectionDto>): ConnectionDto => ({
  id: "c1", channel: "threads", providerAccountId: "p1", accountLabel: null, scopes: [], status: "connected", reauthReason: null,
  expiresAt: "2027-01-01T00:00:00Z", expired: false, keyVersion: 1, hasCredential: true, rowVersion: 1,
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-03T06:15:00Z", revokedAt: null, ...over,
});
const token = (over: Partial<TokenSummary>): TokenSummary => ({
  id: "t1", label: "작업 PC", createdAt: "2026-12-01T00:00:00Z", expiresAt: "2027-01-01T00:00:00Z", lastUsedAt: null, revokedAt: null, state: "active", ...over,
});
const ok = (connections: ConnectionDto[]): ConnectionListOutcome => ({ status: "ok", connections });
const toks = (tokens: TokenSummary[]): ListOutcome => ({ status: "ok", tokens });

describe("수치 카드 값", () => {
  it("읽었을 때만 숫자(0 포함), 연결 전·조회 실패를 나눈다", () => {
    expect(metricValue({ status: "ok", data: [] }, () => 0)).toEqual({ tone: "value", text: "0건" });
    expect(metricValue({ status: "not_configured" }, () => 0)).toEqual({ tone: "waiting", text: "연결 전" });
    expect(metricValue({ status: "schema_missing" }, () => 0)).toEqual({ tone: "waiting", text: "연결 전" });
    expect(metricValue({ status: "error" }, () => 0)).toEqual({ tone: "error", text: "조회 실패" });
  });
});

describe("채널 연결 상태 카드", () => {
  it("연결 없음: 연결 전, 준비 중(필요한 것), 링크는 필요한 연결 등록", () => {
    const cards = buildChannelCards(ok([]), toks([]), false);
    const [threads, blog] = cards;
    expect(cards.map((c) => c.channel)).toEqual(["threads", "blog"]); // Instagram 카드는 12-06 뺌
    expect(threads).toMatchObject({ ready: false, connection: { tone: "waiting", text: "연결 전" }, automation: { tone: "waiting", text: "준비 중(필요한 것: Threads 계정 연결, 실제 게시 허용)" }, lastChecked: { tone: "none", text: "확인 기록 없음" } });
    expect([threads?.menu, blog?.menu]).toEqual(["쓰레드 자동화", "블로그 자동화"]);
    expect(blog).toMatchObject({ ready: false, connection: { tone: "none", text: "연결 대상 아님" }, automation: { text: "준비 중(필요한 것: 확장 인증 토큰)" } });
  });

  it("연결됨: 계정 수와 마지막 확인 시각, gate가 닫혀 있으면 자동화는 준비 중", () => {
    const [threads] = buildChannelCards(ok([conn({}), conn({ id: "c2", updatedAt: "2026-12-02T00:00:00Z" }), conn({ id: "c3", status: "revoked", revokedAt: "2026-12-03T00:00:00Z" })]), toks([]), false);
    expect(threads).toMatchObject({ ready: true, connection: { tone: "value", text: "연결됨 2개" }, automation: { tone: "waiting", text: "준비 중(필요한 것: 실제 게시 허용)" } });
    expect(threads?.lastChecked.text).toMatch(/2026\. 12\. 3\..*3:15 KST/);
    expect(buildChannelCards(ok([conn({})]), toks([]), true)[0]?.automation).toEqual({ tone: "value", text: "쓸 수 있음" });
  });

  it("재인증 필요·만료는 오류, 해제된 연결은 세지 않는다", () => {
    expect(buildChannelCards(ok([conn({ status: "reauth_required" })]), toks([]), false)[0]?.connection).toEqual({ tone: "error", text: "재인증 필요" });
    expect(buildChannelCards(ok([conn({ expired: true })]), toks([]), false)[0]?.connection).toEqual({ tone: "error", text: "만료" });
    expect(buildChannelCards(ok([conn({ status: "revoked", revokedAt: "2026-12-03T00:00:00Z" })]), toks([]), false)[0]?.connection).toEqual({ tone: "waiting", text: "연결 전" });
  });

  it("읽기 실패: 서버 준비 전은 연결 전, 그 밖은 확인 실패(0으로 보이지 않음)", () => {
    expect(buildChannelCards({ status: "not_ready" }, { status: "not_ready" }, false)[0]?.connection).toEqual({ tone: "waiting", text: "연결 전" });
    const [threads, blog] = buildChannelCards({ status: "bad_response" }, { status: "bad_response" }, false);
    expect(threads?.connection).toEqual({ tone: "error", text: "확인 실패" });
    expect(blog?.automation).toEqual({ tone: "error", text: "확인 실패" });
  });

  it("블로그: 사용 중 확장 토큰이 있으면 쓸 수 있음, 철회·만료 토큰은 세지 않는다", () => {
    expect(buildChannelCards(ok([]), toks([token({ state: "revoked" }), token({ id: "t2", state: "expired" })]), false)[1]?.ready).toBe(false);
    const blog = buildChannelCards(ok([]), toks([token({ lastUsedAt: "2026-12-03T06:15:00Z" })]), false)[1];
    expect(blog).toMatchObject({ ready: true, automation: { tone: "value", text: "쓸 수 있음(확장 입력 뒤 직접 발행)" } });
    expect(blog?.lastChecked.tone).toBe("value");
  });
});

describe("대시보드 화면 구조", () => {
  const src = readFileSync(join(process.cwd(), "src/app/admin/distribution/page.tsx"), "utf8");
  it("순서: 전체 현황 → 채널 연결 상태 → 조치 필요 → 최근 원고·작업 → 콘텐츠 시작", () => {
    const order = ["dash-summary", "dash-channels", "dash-attention", "dash-contents", "dash-jobs", "dash-start"].map((id) => src.indexOf(`id="${id}"`));
    expect(order.every((n) => n > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(src).toContain('title="대시보드"');
  });
  it("상태 모양은 낭독하지 않고, 토큰·키 값을 화면에 넘기지 않는다", () => {
    expect(src).toContain('<span aria-hidden="true" className={styles.mark}>');
    expect(src).not.toMatch(/token\.(?:value|secret|hash)|credential\b/i);
  });
});

describe("API 등록 화면 플랫폼 카드(Design 사양 4-3)", () => {
  it("계정 칸: 해제 안 된 연결의 계정 이름, 없으면 없음, 읽기 실패는 따로", () => {
    expect(accountNames(ok([conn({ accountLabel: "@vibe" }), conn({ id: "c2", accountLabel: null }), conn({ id: "c3", status: "revoked", revokedAt: "2026-12-03T00:00:00Z", accountLabel: "@old" })]), "threads")).toEqual({ tone: "value", text: "@vibe, 이름 없는 계정" });
    expect(accountNames(ok([]), "threads")).toEqual({ tone: "none", text: "없음" });
    expect(accountNames({ status: "not_ready" }, "threads")).toEqual({ tone: "waiting", text: "연결 전" });
    expect(accountNames({ status: "bad_response" }, "threads")).toEqual({ tone: "error", text: "확인 실패" });
  });
  it("연결 화면은 '계정 연결 화면에서 확인' 대신 실제 상태를 그린다", () => {
    const page = readFileSync(join(process.cwd(), "src/app/admin/distribution/connections/page.tsx"), "utf8");
    expect(page).not.toContain("계정 연결 화면에서 확인");
    expect(page).toContain("buildChannelCards(connections, tokens, LIVE_GATE_OPEN)");
    expect(page).toContain("accountNames(connections, c)");
  });
});
