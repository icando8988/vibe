/**
 * F04 입금 확인 요청·관리자 입금·환불 서버 계약(BE-F04-PAYMENT-REFUND). 실제 Supabase·네트워크 없음.
 * DB 함수 동작은 tests/db/participation-payment-refund.dbtest.ts가 PGlite로 확인한다.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DOMAIN_ERROR_CODES } from "@/lib/domain/errors";
import {
  cancelOrder,
  closeShortfall,
  listOrders,
  parseAdminResult,
  recordLatePayment,
  refundStep,
  rejectReport,
  reopenRefund,
  verifyPayment,
} from "@/server/participations/admin-core";
import { reportPayment, type ParticipationDeps, type RpcLike } from "@/server/participations/core";

const MIGRATION = readFileSync("supabase/migrations/20261209150000_participation_payment_refund.sql", "utf8");
const ACTOR = "00000000-0000-4000-8000-00000000ad01";
const USER = "00000000-0000-4000-8000-0000000000a1";
const ORDER = "00000000-0000-4000-8000-0000000000d1";
const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const dbOrder = {
  id: ORDER,
  campaign_id: CAMPAIGN,
  quantity: 1,
  total_krw: 18000,
  order_status: "active",
  payment_status: "verified",
  expires_at: null,
  version: 3,
};

function fakeDeps(data: unknown = { ok: true, code: null, message: "ok", replay: false, detail: null, order: dbOrder }, enabled = true) {
  const rpc = vi.fn(async () => ({ data, error: null }));
  const getClient = vi.fn((): RpcLike => ({ rpc }));
  const deps: ParticipationDeps = { enabled, getClient };
  return { deps, rpc, getClient };
}
const target = { actorId: ACTOR, orderId: ORDER, expectedVersion: 2 };

describe("실거래 스위치", () => {
  it("꺼져 있으면 모든 함수가 TRANSACTIONS_DISABLED, DB 연결을 만들지 않는다", async () => {
    const { deps, getClient } = fakeDeps(undefined, false);
    const results = await Promise.all([
      verifyPayment(deps, { ...target, receivedKrw: -1 }),
      rejectReport(deps, { ...target, reason: "" }),
      cancelOrder(deps, { ...target, reason: "x" }),
      refundStep(deps, { ...target, step: "start" }),
      closeShortfall(deps, { actorId: ACTOR, campaignId: CAMPAIGN, reason: "x" }),
      listOrders(deps, { actorId: ACTOR, campaignId: CAMPAIGN }),
      reportPayment(deps, { userId: USER, orderId: ORDER, expectedVersion: 1 }),
    ]);
    for (const r of results) expect(r).toMatchObject({ ok: false, code: "TRANSACTIONS_DISABLED", status: 503 });
    expect(getClient).not.toHaveBeenCalled();
  });

  it("admin-service.ts는 service.ts의 상수 스위치를 쓰고 서비스 연결을 만들지 않는다", async () => {
    vi.resetModules();
    vi.doMock("server-only", () => ({}));
    const create = vi.fn(() => null);
    vi.doMock("@/lib/supabase/admin", () => ({ createSupabaseServiceClient: create }));
    const svc = await import("@/server/participations/admin-service");
    expect(await svc.listOrders({ actorId: ACTOR, campaignId: CAMPAIGN })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(await svc.verifyPayment({ ...target, receivedKrw: 18000 })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    const member = await import("@/server/participations/service");
    expect(await member.reportPayment({ userId: USER, orderId: ORDER, expectedVersion: 1 })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(create).not.toHaveBeenCalled();
    vi.doUnmock("server-only");
    vi.doUnmock("@/lib/supabase/admin");
  });
});

describe("입력 검사(DB를 부르기 전)", () => {
  it.each([
    ["관리자 번호", () => verifyPayment, { ...target, actorId: "x", receivedKrw: 1 }, "INVALID_INPUT"],
    ["version 0", () => verifyPayment, { ...target, expectedVersion: 0, receivedKrw: 1 }, "INVALID_INPUT"],
    ["금액 음수", () => verifyPayment, { ...target, receivedKrw: -1 }, "INVALID_AMOUNT"],
    ["금액 0원(ZERO-FIX)", () => verifyPayment, { ...target, receivedKrw: 0 }, "INVALID_AMOUNT"],
    ["금액 1억 넘음", () => verifyPayment, { ...target, receivedKrw: 100_000_001 }, "INVALID_AMOUNT"],
    ["금액 소수", () => verifyPayment, { ...target, receivedKrw: 1.5 }, "INVALID_AMOUNT"],
    ["대사 참조 101자", () => verifyPayment, { ...target, receivedKrw: 1, reconciliationRef: "가".repeat(101) }, "INVALID_INPUT"],
    ["반려 사유 없음", () => rejectReport, { ...target, reason: "  " }, "INVALID_INPUT"],
    ["취소 사유 없음", () => cancelOrder, { ...target, reason: "" }, "INVALID_INPUT"],
    ["환불 단계 이상", () => refundStep, { ...target, step: "pay" }, "INVALID_INPUT"],
    ["환불 완료 지급 참조 없음", () => refundStep, { ...target, step: "complete" }, "INVALID_INPUT"],
    ["환불 반려 사유 없음", () => refundStep, { ...target, step: "reject" }, "INVALID_INPUT"],
  ] as const)("%s → %s", async (_n, fn, input, code) => {
    const { deps, rpc } = fakeDeps();
    expect(await (fn() as (d: ParticipationDeps, i: unknown) => Promise<unknown>)(deps, input)).toMatchObject({ code });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("미달 처리·목록: 번호 형식, 사유", async () => {
    const { deps, rpc } = fakeDeps();
    expect(await closeShortfall(deps, { actorId: ACTOR, campaignId: "x", reason: "a" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await closeShortfall(deps, { actorId: ACTOR, campaignId: CAMPAIGN, reason: " " })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await listOrders(deps, { actorId: "x", campaignId: CAMPAIGN })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await reportPayment(deps, { userId: USER, orderId: ORDER, expectedVersion: 1, memberNote: "가".repeat(201) })).toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("DB 함수 호출 인자", () => {
  it("관리자 입금 확인·반려·취소·환불·미달·목록·회원 입금 요청", async () => {
    const { deps, rpc } = fakeDeps();
    await verifyPayment(deps, { ...target, receivedKrw: 18000, reconciliationRef: " 대사-1 " });
    expect(rpc).toHaveBeenLastCalledWith("participation_admin_verify_payment", {
      p_actor_id: ACTOR, p_order_id: ORDER, p_expected_version: 2, p_received_krw: 18000, p_reconciliation_ref: "대사-1",
    });
    await rejectReport(deps, { ...target, reason: " 내역 없음 " });
    expect(rpc).toHaveBeenLastCalledWith("participation_admin_reject_report", { p_actor_id: ACTOR, p_order_id: ORDER, p_expected_version: 2, p_reason: "내역 없음" });
    await cancelOrder(deps, { ...target, reason: "요청 승인" });
    expect(rpc).toHaveBeenLastCalledWith("participation_admin_cancel_order", { p_actor_id: ACTOR, p_order_id: ORDER, p_expected_version: 2, p_reason: "요청 승인" });
    await refundStep(deps, { ...target, step: "complete", payoutRef: "지급-1" });
    expect(rpc).toHaveBeenLastCalledWith("participation_admin_refund_step", {
      p_actor_id: ACTOR, p_order_id: ORDER, p_expected_version: 2, p_step: "complete", p_payout_ref: "지급-1", p_note: null,
    });
    await closeShortfall(deps, { actorId: ACTOR, campaignId: CAMPAIGN, reason: "미달" });
    expect(rpc).toHaveBeenLastCalledWith("participation_admin_close_shortfall", { p_actor_id: ACTOR, p_campaign_id: CAMPAIGN, p_reason: "미달" });
    await listOrders(deps, { actorId: ACTOR, campaignId: CAMPAIGN });
    expect(rpc).toHaveBeenLastCalledWith("participation_admin_list_orders", { p_actor_id: ACTOR, p_campaign_id: CAMPAIGN });
    await reportPayment(deps, { userId: USER, orderId: ORDER, expectedVersion: 1, memberNote: "  " });
    expect(rpc).toHaveBeenLastCalledWith("participation_report_payment", { p_user_id: USER, p_order_id: ORDER, p_expected_version: 1, p_member_note: null });
  });
});

describe("관리자 결과 모양", () => {
  it("성공 + 주문 없음(미달 처리·목록)도 받는다, detail 그대로", () => {
    expect(parseAdminResult({ ok: true, code: null, message: "m", replay: false, order: null, detail: { cancelled: 2 } })).toEqual({
      ok: true, replay: false, message: "m", order: null, detail: { cancelled: 2 },
    });
  });
  it.each([
    ["null", null],
    ["성공인데 코드", { ok: true, code: "CONFLICT", message: "m", order: null }],
    ["모르는 코드", { ok: false, code: "NOPE", message: "m", order: null }],
    ["주문 모양 틀림", { ok: true, code: null, message: "m", order: { id: 1 } }],
  ] as const)("%s → NOT_CONFIGURED", (_n, raw) => {
    expect(parseAdminResult(raw)).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
  });
  it("실패 결과는 코드·상태·주문을 전달", () => {
    expect(parseAdminResult({ ok: false, code: "CONFLICT", message: "바뀜", order: dbOrder, detail: null })).toMatchObject({
      ok: false, code: "CONFLICT", status: 409, order: { id: ORDER, version: 3 },
    });
  });
});

describe("SQL과 TS 계약 맞춤", () => {
  it("F04 migration이 돌려주는 오류 코드는 모두 DOMAIN_ERROR_CODES 안", () => {
    const codes = [...MIGRATION.matchAll(/participation_result\('([A-Z_]+)'/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(20);
    for (const c of new Set(codes)) expect(DOMAIN_ERROR_CODES as readonly string[], c).toContain(c);
  });

  it.each([
    ["participation_report_payment", ["p_user_id", "p_order_id", "p_expected_version", "p_member_note"]],
    ["participation_admin_verify_payment", ["p_actor_id", "p_order_id", "p_expected_version", "p_received_krw", "p_reconciliation_ref"]],
    ["participation_admin_reject_report", ["p_actor_id", "p_order_id", "p_expected_version", "p_reason"]],
    ["participation_admin_cancel_order", ["p_actor_id", "p_order_id", "p_expected_version", "p_reason"]],
    ["participation_admin_refund_step", ["p_actor_id", "p_order_id", "p_expected_version", "p_step", "p_payout_ref", "p_note"]],
    ["participation_admin_close_shortfall", ["p_actor_id", "p_campaign_id", "p_reason"]],
    ["participation_admin_list_orders", ["p_actor_id", "p_campaign_id"]],
  ] as const)("%s 인자 이름·순서가 서버 호출과 같다", (fn, expected) => {
    const m = MIGRATION.match(new RegExp(`create or replace function public\\.${fn}\\(([^)]*)\\)`));
    expect(m, fn).not.toBeNull();
    const names = m![1]!.split(",").map((p) => p.trim().split(/\s+/)[0]);
    expect(names).toEqual([...expected]);
  });
});

describe("R5 반려 취소·늦게 온 돈(20261209170000)", () => {
  const R5 = readFileSync("supabase/migrations/20261209170000_participation_refund_reopen_late_money.sql", "utf8");

  it("실거래 스위치가 꺼져 있으면 TRANSACTIONS_DISABLED, DB 연결 없음", async () => {
    const { deps, getClient } = fakeDeps(undefined, false);
    expect(await reopenRefund(deps, { ...target, reason: "x" })).toMatchObject({ code: "TRANSACTIONS_DISABLED", status: 503 });
    expect(await recordLatePayment(deps, { ...target, receivedKrw: 1000, reason: "x" })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(getClient).not.toHaveBeenCalled();
  });

  it.each([
    ["반려 취소 사유 없음", () => reopenRefund, { ...target, reason: "  " }, "INVALID_INPUT"],
    ["반려 취소 사유 1001자", () => reopenRefund, { ...target, reason: "가".repeat(1001) }, "INVALID_INPUT"],
    ["반려 취소 version 0", () => reopenRefund, { ...target, expectedVersion: 0, reason: "a" }, "INVALID_INPUT"],
    ["늦은 돈 0원", () => recordLatePayment, { ...target, receivedKrw: 0, reason: "a" }, "INVALID_AMOUNT"],
    ["늦은 돈 1억 넘음", () => recordLatePayment, { ...target, receivedKrw: 100_000_001, reason: "a" }, "INVALID_AMOUNT"],
    ["늦은 돈 소수", () => recordLatePayment, { ...target, receivedKrw: 1.5, reason: "a" }, "INVALID_AMOUNT"],
    ["늦은 돈 사유 없음", () => recordLatePayment, { ...target, receivedKrw: 1, reason: "" }, "INVALID_INPUT"],
    ["늦은 돈 참조 101자", () => recordLatePayment, { ...target, receivedKrw: 1, reason: "a", reconciliationRef: "가".repeat(101) }, "INVALID_INPUT"],
    ["늦은 돈 주문 번호", () => recordLatePayment, { ...target, orderId: "x", receivedKrw: 1, reason: "a" }, "INVALID_INPUT"],
  ] as const)("%s → %s", async (_n, fn, input, code) => {
    const { deps, rpc } = fakeDeps();
    expect(await (fn() as (d: ParticipationDeps, i: unknown) => Promise<unknown>)(deps, input)).toMatchObject({ code });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("DB 함수 호출 인자(앞뒤 빈칸 정리)", async () => {
    const { deps, rpc } = fakeDeps();
    await reopenRefund(deps, { ...target, reason: " 계좌 확인됨 " });
    expect(rpc).toHaveBeenLastCalledWith("participation_admin_reopen_refund", {
      p_actor_id: ACTOR, p_order_id: ORDER, p_expected_version: 2, p_reason: "계좌 확인됨",
    });
    await recordLatePayment(deps, { ...target, receivedKrw: 5000, reason: " 늦은 입금 ", reconciliationRef: "  " });
    expect(rpc).toHaveBeenLastCalledWith("participation_admin_record_late_payment", {
      p_actor_id: ACTOR, p_order_id: ORDER, p_expected_version: 2, p_received_krw: 5000, p_reconciliation_ref: null, p_reason: "늦은 입금",
    });
  });

  it("R5 오류 코드는 DOMAIN_ERROR_CODES 안, 인자 이름·순서는 서버 호출과 같음", () => {
    const codes = [...R5.matchAll(/participation_result\('([A-Z_]+)'/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(10);
    for (const c of new Set(codes)) expect(DOMAIN_ERROR_CODES as readonly string[], c).toContain(c);
    for (const [fn, expected] of [
      ["participation_admin_reopen_refund", ["p_actor_id", "p_order_id", "p_expected_version", "p_reason"]],
      ["participation_admin_record_late_payment",
        ["p_actor_id", "p_order_id", "p_expected_version", "p_received_krw", "p_reconciliation_ref", "p_reason"]],
    ] as const) {
      const m = R5.match(new RegExp(`create or replace function public\\.${fn}\\(([^)]*)\\)`));
      expect(m, fn).not.toBeNull();
      expect(m![1]!.split(",").map((p) => p.trim().split(/\s+/)[0])).toEqual([...expected]);
    }
  });
});
