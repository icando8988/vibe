/**
 * 상단 메뉴 '티스토리' 입구(/admin/automation/tistory): 승인 관리자 전용 수동 발행 대기 목록.
 * 화면: 전용 읽기 함수(listTistoryQueue) 결과의 제목·대기 상태·작업 링크, 건수, 다음 목록·처음 목록, 빈 목록·실패, 관리자 문지기.
 * 서버 TS 층: 입력 검사, DB 응답 모양 검사(다음 위치 글자 그대로), 관리자 아님 42501 → DENIED.
 */
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listTistoryQueue } from "@/server/publish-hub/core";
import type { TistoryQueueEntry } from "@/server/publish-hub/service";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ viewer: {} as Record<string, unknown>, listTistoryQueue: vi.fn() }));
vi.mock("@/lib/auth/viewer", () => ({ getViewer: async () => m.viewer }));
vi.mock("@/server/publish-hub/service", () => ({ listTistoryQueue: m.listTistoryQueue }));
vi.mock("@/server/distribution/runtime-controls-view", () => ({ readLiveControls: async () => ({ status: "ok", data: [] }) }));

const { TistoryQueue, tistoryTargetHref, tistoryNextHref, tistoryQueueCursor } = await import("@/app/admin/automation/tistory/_view/tistory-queue");
const { default: TistoryPage } = await import("@/app/admin/automation/tistory/page");

const ACTOR = "11111111-1111-4111-8111-111111111111";
const ADMIN = { kind: "member", approval: "approved", roles: ["admin"], userId: ACTOR };
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const AT = "2026-11-01T00:10:00.123456+00:00";
const entry = (n: number, o: Partial<TistoryQueueEntry> = {}): TistoryQueueEntry => ({
  targetId: id(100 + n), itemId: id(n), title: `원문 ${n}`, waitingSince: "2026-12-09T05:00:00+00:00", preparedAt: null, copiedAt: null, ...o,
});
const ROWS = [entry(1, { copiedAt: "2026-12-10T05:00:00+00:00", preparedAt: "2026-12-09T05:00:00+00:00" }), entry(2, { title: "" })];
const queue = (result: Parameters<typeof TistoryQueue>[0]["result"]) => renderToStaticMarkup(createElement(TistoryQueue, { result }));
const page = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await TistoryPage({ searchParams: Promise.resolve(sp) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TISTORY_AUTO_POSTING_URL", undefined);
  m.viewer = { ...ADMIN };
});
afterEach(() => vi.unstubAllEnvs());

describe("티스토리 대기 목록 화면", () => {
  it("줄마다 제목·대기 딱지·대기 시작·복사 여부·작업 링크, 건수는 전체 수, 위에 연결 설정", () => {
    const h = queue({ ok: true, rows: ROWS, total: 7, next: null, paged: false });
    expect(h).toContain("직접 올릴 글 7건");
    expect(h).toContain("원문 1<");
    expect(h).toContain("(제목 없음)");
    expect(h.split("티스토리에서 발행 필요").length - 1).toBe(2);
    expect(h).toContain("부터 기다림, 12월 10일 오후 2:00 본문 복사함");
    expect(h).toContain("아직 복사 안 함");
    expect(h).toContain(`href="/admin/publish/${id(1)}#target-tistory"`);
    expect(h.split("복사하고 올린 주소 적기").length - 1).toBe(2);
    expect(h).toContain('href="/admin/publish/settings"');
    expect(h).not.toContain("다음 목록");
    expect(tistoryTargetHref("a b")).toBe("/admin/publish/a%20b#target-tistory");
  });

  it("다음 목록: DB가 준 위치 글자 그대로 주소에, 이어 본 쪽은 처음 목록으로", () => {
    const next = { waitingSince: AT, targetId: id(102) };
    const h = queue({ ok: true, rows: ROWS, total: 120, next, paged: true });
    expect(h).toContain(`href="${tistoryNextHref(next).replace(/&/g, "&amp;")}"`);
    expect(tistoryNextHref(next)).toBe(`/admin/automation/tistory?after_at=${encodeURIComponent(AT).replace(/%20/g, "+")}&after_id=${id(102)}`);
    expect(h).toContain('href="/admin/automation/tistory">처음 목록으로');
    expect(tistoryQueueCursor({ after_at: AT, after_id: id(102) })).toEqual(next);
    for (const sp of [{ after_at: AT }, { after_id: id(1) }, { after_at: "어제", after_id: id(1) }, { after_at: AT, after_id: "x" }, { after_at: "2".repeat(41), after_id: id(1) }]) {
      expect(tistoryQueueCursor(sp)).toBeNull();
    }
  });

  it("R3 주소 위치는 DB가 내보내는 timestamptz 모양만: 원문 그대로 받고, 손댄 값은 처음 목록(null)", () => {
    const ok = [AT, "2026-11-01T00:10:00+00:00", "2026-11-01T09:10:00.1+09:00", "2026-11-01T05:55:00.12345+05:45", "2026-10-31T20:40:00.000001-03:30", "1900-01-01T08:27:52+08:27:52", "2028-02-29T00:00:00+00:00"];
    for (const at of ok) expect(tistoryQueueCursor({ after_at: at, after_id: id(5) }), at).toEqual({ waitingSince: at, targetId: id(5) });
    const bad = ["12", "1", "2026", "2026-11-01", "2026-11-01T00:10:00", "2026-11-01 00:10:00+00", "2026-11-01T00:10:00Z", "2026-11-01T00:10:00.1234567+00:00",
      "2026-02-30T00:00:00+00:00", "2027-02-29T00:00:00+00:00", "0000-01-01T00:00:00+00:00", "2026-13-01T00:00:00+00:00", "2026-11-01T24:00:00+00:00", "2026-11-01T00:60:00+00:00",
      "2026-11-01T00:10:00+16:00", "2026-11-01T00:10:00+09", " " + AT, AT + "\n", "２０２６-11-01T00:10:00+00:00", ""];
    for (const at of bad) expect(tistoryQueueCursor({ after_at: at, after_id: id(5) }), at).toBeNull();
    expect(tistoryQueueCursor({ after_at: [AT, AT], after_id: id(5) })).toBeNull();
    expect(tistoryQueueCursor({ after_at: AT, after_id: [id(5)] })).toBeNull();
    expect(tistoryQueueCursor({ after_at: AT, after_id: "00000000-0000-0000-0000-000000000005" })).toBeNull();
  });

  it("빈 목록: 안내와 발행 화면 링크(이어 본 쪽은 끝 안내), 실패: 오류 안내만", () => {
    const empty = queue({ ok: true, rows: [], total: 0, next: null, paged: false });
    expect(empty).toContain("직접 올릴 글 0건");
    expect(empty).toContain("티스토리에서 직접 올릴 글이 없습니다.");
    expect(empty).toContain('href="/admin/publish"');
    expect(empty).not.toContain("불러오지 못했습니다");
    const end = queue({ ok: true, rows: [], total: 3, next: null, paged: true });
    expect(end).toContain("이 뒤로는 기다리는 글이 없습니다.");
    expect(end).toContain("처음 목록으로");
    const bad = queue({ ok: false, message: "DB 연결 실패" });
    expect(bad).toContain("티스토리 대기 목록을 불러오지 못했습니다");
    expect(bad).toContain("DB 연결 실패");
    expect(bad).not.toMatch(/직접 올릴 글 \d+건/);
    expect(bad).not.toContain("직접 올릴 글이 없습니다");
  });

  it("원문 화면 대상 줄에 채널 자리표(target-티스토리 등)가 있다", () => {
    const src = readFileSync(`${process.cwd()}/src/app/admin/publish/_view/target-row.tsx`, "utf8");
    expect(src).toContain('<li id={`target-${t.platform}`}');
  });

  it("화면: 승인 관리자가 아니면 목록을 부르지 않고 관리자 안내", async () => {
    vi.stubEnv("TISTORY_AUTO_POSTING_URL", "https://posting.example.test/dashboard");
    m.viewer = { kind: "member", approval: "pending", roles: [], userId: ACTOR };
    const h = await page();
    expect(h).toContain("승인된 관리자만 이용할 수 있습니다");
    expect(h).not.toContain("https://posting.example.test/dashboard");
    expect(m.listTistoryQueue).not.toHaveBeenCalled();
  });

  it("확장 키트 주소를 연결하면 자동포스팅과 수동 발행 목록을 함께 표시한다", async () => {
    vi.stubEnv("TISTORY_AUTO_POSTING_URL", "https://posting.example.test/dashboard");
    m.listTistoryQueue.mockResolvedValueOnce({ ok: true, data: { rows: ROWS, total: 2, nextCursor: null } });
    const h = await page();
    expect(h).toContain('href="https://posting.example.test/dashboard"');
    expect(h).toContain("티스토리 자동포스팅 열기");
    expect(h).toContain("직접 올릴 글 2건");
  });

  it("운영 주소가 없거나 안전하지 않으면 링크를 표시하지 않고 수동 발행은 제공한다", async () => {
    for (const address of [undefined, "http://posting.example.test", "javascript:alert(1)", "https://user:secret@posting.example.test", "https://posting.example.test/?token=value"]) {
      vi.stubEnv("TISTORY_AUTO_POSTING_URL", address);
      m.listTistoryQueue.mockResolvedValueOnce({ ok: true, data: { rows: ROWS, total: 2, nextCursor: null } });
      const h = await page();
      expect(h).toContain("운영 주소가 아직 연결되지 않았습니다");
      expect(h).not.toContain("티스토리 자동포스팅 열기");
      expect(h).toContain("직접 올릴 글 2건");
    }
  });

  it("화면: 관리자는 50건씩, 주소의 위치로 이어 부르고, 실패 응답과 예외는 오류 안내", async () => {
    m.listTistoryQueue.mockResolvedValueOnce({ ok: true, data: { rows: ROWS, total: 2, nextCursor: null } });
    const ok = await page();
    expect(m.listTistoryQueue).toHaveBeenLastCalledWith({ actorId: ACTOR, limit: 50, after: null });
    expect(ok).toContain("직접 올릴 글 2건");
    expect(ok).not.toContain("준비 중입니다");
    m.listTistoryQueue.mockResolvedValueOnce({ ok: true, data: { rows: [], total: 2, nextCursor: null } });
    await page({ after_at: AT, after_id: id(102) });
    expect(m.listTistoryQueue).toHaveBeenLastCalledWith({ actorId: ACTOR, limit: 50, after: { waitingSince: AT, targetId: id(102) } });
    // R3: 손댄 주소(after_at=12, 하나만, 틀린 번호)는 DB를 거치지 않고 처음 목록으로 부른다(실패 안내 아님)
    for (const sp of [{ after_at: "12", after_id: id(102) }, { after_at: AT }, { after_at: AT, after_id: "x" }] as Record<string, string>[]) {
      m.listTistoryQueue.mockResolvedValueOnce({ ok: true, data: { rows: ROWS, total: 2, nextCursor: null } });
      const h = await page(sp);
      expect(m.listTistoryQueue).toHaveBeenLastCalledWith({ actorId: ACTOR, limit: 50, after: null });
      expect(h).toContain("직접 올릴 글 2건");
    }
    m.listTistoryQueue.mockResolvedValueOnce({ ok: false, code: "FAILED", message: "목록 실패" });
    expect(await page()).toContain("목록 실패");
    m.listTistoryQueue.mockRejectedValueOnce(new Error("boom"));
    const ex = await page();
    expect(ex).toContain("티스토리 대기 목록을 불러오지 못했습니다");
    expect(ex).not.toContain("boom");
  });
});

describe("listTistoryQueue 서버 층", () => {
  const rpc = vi.fn();
  const deps = { getClient: () => ({ rpc }) } as unknown as Parameters<typeof listTistoryQueue>[0];
  const good = { ok: true, total: 3, rows: [{ target_id: id(101), item_id: id(1), title: "원문 1", waiting_since: AT, prepared_at: AT, copied_at: null }], next_cursor: { waiting_since: AT, target_id: id(101) } };

  it("DB 함수 인자, 다음 위치 시각 글자 그대로(마이크로초 유지)", async () => {
    rpc.mockResolvedValueOnce({ data: good, error: null });
    const r = await listTistoryQueue(deps, { actorId: ACTOR, limit: 50, after: { waitingSince: AT, targetId: id(100) } });
    expect(rpc).toHaveBeenLastCalledWith("publish_hub_list_tistory_queue", { p_actor_id: ACTOR, p_limit: 50, p_after_at: AT, p_after_id: id(100) });
    expect(r).toEqual({ ok: true, data: { total: 3, rows: [{ targetId: id(101), itemId: id(1), title: "원문 1", waitingSince: AT, preparedAt: AT, copiedAt: null }], nextCursor: { waitingSince: AT, targetId: id(101) } } });
  });

  it("입력 검사: 관리자 번호·개수 1~100·다음 위치, DB를 부르지 않음", async () => {
    rpc.mockClear();
    for (const i of [{ actorId: "x", limit: 10 }, { actorId: ACTOR, limit: 0 }, { actorId: ACTOR, limit: 101 }, { actorId: ACTOR, limit: 1.5 }, { actorId: ACTOR, limit: 10, after: { waitingSince: "어제", targetId: id(1) } }, { actorId: ACTOR, limit: 10, after: { waitingSince: "12", targetId: id(1) } }, { actorId: ACTOR, limit: 10, after: { waitingSince: "2026-02-30T00:00:00+00:00", targetId: id(1) } }, { actorId: ACTOR, limit: 10, after: { waitingSince: AT, targetId: "x" } }]) {
      expect(await listTistoryQueue(deps, i)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it("모양이 틀린 응답은 FAILED, 관리자 아님(42501)은 DENIED, DB 실패 코드는 그대로", async () => {
    const bads = [
      { ...good, rows: "x" }, { ...good, total: -1 }, { ...good, rows: [{ ...good.rows[0], target_id: "x" }] },
      { ...good, rows: [{ ...good.rows[0], waiting_since: "어제" }] }, { ...good, rows: [{ ...good.rows[0], copied_at: 3 }] },
      { ...good, next_cursor: { waiting_since: AT } }, { ...good, rows: [{ ...good.rows[0], title: null }] },
      { ...good, next_cursor: { waiting_since: "12", target_id: id(101) } }, { ...good, rows: [{ ...good.rows[0], prepared_at: "2026-11-01" }] },
    ];
    for (const d of bads) {
      rpc.mockResolvedValueOnce({ data: d, error: null });
      expect(await listTistoryQueue(deps, { actorId: ACTOR, limit: 10 }), JSON.stringify(d)).toMatchObject({ ok: false, code: "FAILED" });
    }
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    expect(await listTistoryQueue(deps, { actorId: ACTOR, limit: 10 })).toMatchObject({ ok: false, code: "DENIED" });
    rpc.mockResolvedValueOnce({ data: { ok: false, code: "INVALID_INPUT", message: "목록 개수는 1에서 100 사이여야 합니다." }, error: null });
    expect(await listTistoryQueue(deps, { actorId: ACTOR, limit: 10 })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });
});
