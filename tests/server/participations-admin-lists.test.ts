/**
 * BE-ADMIN-PARTICIPATION-API 관리자 캠페인 목록·신청 거르기·실패 알림 다시 보내기 서버 계약. 실제 Supabase·네트워크 없음.
 * DB 동작은 tests/db/participation-admin-lists.dbtest.ts가 PGlite로 확인한다.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DOMAIN_ERROR_CODES } from "@/lib/domain/errors";
import { retryOutboxItem } from "@/server/notifications/outbox-core";
import { listCampaigns, ORDER_FILTERS, searchOrders } from "@/server/participations/admin-core";
import type { ParticipationDeps, RpcLike } from "@/server/participations/core";

const MIG = readFileSync("supabase/migrations/20261209180000_participation_admin_lists_retry.sql", "utf8");
const ACTOR = "00000000-0000-4000-8000-00000000ad01";
const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const ITEM = "00000000-0000-4000-8000-0000000000e1";

function fakeDeps(data: unknown = { ok: true, code: null, message: "", replay: false, order: null, detail: {} }, enabled = true) {
  const rpc = vi.fn(async () => ({ data, error: null }));
  const getClient = vi.fn((): RpcLike => ({ rpc }));
  const deps: ParticipationDeps = { enabled, getClient };
  return { deps, rpc, getClient };
}

describe("실거래 스위치", () => {
  it("꺼져 있으면 세 함수 모두 TRANSACTIONS_DISABLED, DB 연결을 만들지 않는다", async () => {
    const { deps, getClient } = fakeDeps(undefined, false);
    for (const r of [
      await listCampaigns(deps, { actorId: ACTOR }),
      await searchOrders(deps, { actorId: "x", filter: "nope" as never }),
      await retryOutboxItem(deps, { actorId: ACTOR, id: ITEM, reason: "" }),
    ]) {
      expect(r).toMatchObject({ ok: false, code: "TRANSACTIONS_DISABLED", status: 503 });
    }
    expect(getClient).not.toHaveBeenCalled();
  });

  it("service 배선은 상수 스위치를 쓰고 서비스 연결을 만들지 않는다", async () => {
    vi.resetModules();
    vi.doMock("server-only", () => ({}));
    const create = vi.fn(() => null);
    vi.doMock("@/lib/supabase/admin", () => ({ createSupabaseServiceClient: create }));
    const admin = await import("@/server/participations/admin-service");
    const outbox = await import("@/server/notifications/outbox-service");
    expect(await admin.listCampaigns({ actorId: ACTOR })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(await admin.searchOrders({ actorId: ACTOR })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(await outbox.retryOutboxItem({ actorId: ACTOR, id: ITEM, reason: "x" })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(admin.ORDER_FILTERS).toEqual(ORDER_FILTERS);
    expect(create).not.toHaveBeenCalled();
    vi.doUnmock("server-only");
    vi.doUnmock("@/lib/supabase/admin");
  }, 60_000);
});

describe("호출 인자와 기본값", () => {
  it("캠페인 목록", async () => {
    const { deps, rpc } = fakeDeps();
    await listCampaigns(deps, { actorId: ACTOR });
    expect(rpc).toHaveBeenLastCalledWith("participation_admin_list_campaigns", { p_actor_id: ACTOR });
  });

  it("신청 거르기: 기본값(전체 캠페인·all·50·0), 날짜는 ISO로 바꿔 넘김", async () => {
    const { deps, rpc } = fakeDeps();
    await searchOrders(deps, { actorId: ACTOR });
    expect(rpc).toHaveBeenLastCalledWith("participation_admin_search_orders", {
      p_actor_id: ACTOR, p_campaign_id: null, p_filter: "all", p_from: null, p_to: null, p_limit: 50, p_offset: 0,
    });
    await searchOrders(deps, {
      actorId: ACTOR, campaignId: CAMPAIGN, filter: "todo", from: "2026-12-01T00:00:00+09:00", to: new Date("2026-12-08T00:00:00Z"),
      limit: 200, offset: 100,
    });
    expect(rpc).toHaveBeenLastCalledWith("participation_admin_search_orders", {
      p_actor_id: ACTOR, p_campaign_id: CAMPAIGN, p_filter: "todo", p_from: "2026-11-30T15:00:00.000Z", p_to: "2026-12-08T00:00:00.000Z",
      p_limit: 200, p_offset: 100,
    });
  });

  it("다시 보내기: 사유 다듬어 넘김", async () => {
    const { deps, rpc } = fakeDeps();
    await retryOutboxItem(deps, { actorId: ACTOR, id: ITEM, reason: " 메일 서버 복구 " });
    expect(rpc).toHaveBeenLastCalledWith("notification_outbox_admin_retry", { p_actor_id: ACTOR, p_id: ITEM, p_reason: "메일 서버 복구" });
  });
});

describe("입력 검사(DB를 부르기 전)", () => {
  it.each([
    ["목록 관리자 번호", () => listCampaigns(fakeDeps().deps, { actorId: "x" })],
    ["거르기 캠페인 번호", () => searchOrders(fakeDeps().deps, { actorId: ACTOR, campaignId: "x" })],
    ["거르기 이름", () => searchOrders(fakeDeps().deps, { actorId: ACTOR, filter: "nope" as never })],
    ["기간 날짜 아님", () => searchOrders(fakeDeps().deps, { actorId: ACTOR, from: "어제" })],
    ["기간 같음", () => searchOrders(fakeDeps().deps, { actorId: ACTOR, from: "2026-12-05", to: "2026-12-05" })],
    ["기간 거꾸로", () => searchOrders(fakeDeps().deps, { actorId: ACTOR, from: "2026-12-06", to: "2026-12-05" })],
    ["개수 0", () => searchOrders(fakeDeps().deps, { actorId: ACTOR, limit: 0 })],
    ["개수 201", () => searchOrders(fakeDeps().deps, { actorId: ACTOR, limit: 201 })],
    ["개수 소수", () => searchOrders(fakeDeps().deps, { actorId: ACTOR, limit: 1.5 })],
    ["건너뛰기 음수", () => searchOrders(fakeDeps().deps, { actorId: ACTOR, offset: -1 })],
    ["건너뛰기 100001", () => searchOrders(fakeDeps().deps, { actorId: ACTOR, offset: 100_001 })],
    ["다시 보내기 사유 없음", () => retryOutboxItem(fakeDeps().deps, { actorId: ACTOR, id: ITEM, reason: "  " })],
    ["다시 보내기 사유 501자", () => retryOutboxItem(fakeDeps().deps, { actorId: ACTOR, id: ITEM, reason: "가".repeat(501) })],
    ["다시 보내기 알림 번호", () => retryOutboxItem(fakeDeps().deps, { actorId: ACTOR, id: "x", reason: "a" })],
  ] as const)("%s → INVALID_INPUT", async (_n, fn) => {
    expect(await fn()).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });

  it("검사에 걸리면 DB를 부르지 않는다", async () => {
    const { deps, rpc } = fakeDeps();
    await searchOrders(deps, { actorId: ACTOR, limit: 0 });
    await retryOutboxItem(deps, { actorId: ACTOR, id: ITEM, reason: "" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("DB 결과 모양이 틀리면 NOT_CONFIGURED", async () => {
    const { deps } = fakeDeps({ nope: true });
    expect(await listCampaigns(deps, { actorId: ACTOR })).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
  });
});

describe("SQL과 TS 계약 맞춤", () => {
  it("오류 코드는 DOMAIN_ERROR_CODES 안, 발송 없음", () => {
    const codes = [...MIG.matchAll(/participation_result\('([A-Z_]+)'/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(5);
    for (const c of new Set(codes)) expect(DOMAIN_ERROR_CODES as readonly string[], c).toContain(c);
    const code = MIG.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n");
    expect(code).not.toMatch(/set\s+status\s*=\s*'sent'/);
    expect(code).not.toMatch(/status\s*=\s*'sent'\s*,/);
    expect([...code.matchAll(/set\s+status\s*=\s*'([a-z]+)'/g)].map((m) => m[1])).toEqual(["pending"]);
    expect(code).not.toMatch(/net\.http|pg_net|smtp/i);
  });

  it("거르기 이름 목록이 SQL과 같다", () => {
    const m = MIG.match(/v_filter not in \(([^)]*)\)/);
    expect(m).not.toBeNull();
    expect([...m![1]!.matchAll(/'([a-z]+)'/g)].map((x) => x[1])).toEqual([...ORDER_FILTERS]);
  });

  it.each([
    ["participation_admin_list_campaigns", ["p_actor_id"]],
    ["participation_admin_search_orders", ["p_actor_id", "p_campaign_id", "p_filter", "p_from", "p_to", "p_limit", "p_offset"]],
    ["notification_outbox_admin_retry", ["p_actor_id", "p_id", "p_reason"]],
  ] as const)("%s 인자 이름·순서가 서버 호출과 같다", (fn, expected) => {
    const m = MIG.match(new RegExp(`create or replace function public\\.${fn}\\(([^)]*)\\)`));
    expect(m, fn).not.toBeNull();
    expect(m![1]!.split(",").map((p) => p.trim().split(/\s+/)[0])).toEqual([...expected]);
  });
});
