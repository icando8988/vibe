/**
 * F03 참여·취소 서버 계약(BE-F03-JOIN-CANCEL-QTY-ON-0B74901F). 실제 Supabase·네트워크 없음.
 * DB 함수 동작 자체는 tests/db/participation-apply-cancel.dbtest.ts가 PGlite로 확인한다.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DOMAIN_ERROR_CODES } from "@/lib/domain/errors";
import {
  applyParticipation,
  cancelParticipation,
  parseParticipationResult,
  type ParticipationDeps,
  type RpcLike,
} from "@/server/participations/core";

const MIGRATION = readFileSync("supabase/migrations/20261209130000_participation_apply_cancel.sql", "utf8");

const USER = "00000000-0000-4000-8000-0000000000a1";
const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const ORDER = "00000000-0000-4000-8000-0000000000d1";
const KEY = "f03-key-0000000000001";

const dbOrder = {
  id: ORDER,
  campaign_id: CAMPAIGN,
  quantity: 2,
  total_krw: 33000,
  order_status: "active",
  payment_status: "unpaid",
  expires_at: "2026-12-10T00:00:00+00:00",
  version: 1,
};

function fakeDeps(data: unknown, error: unknown = null, enabled = true) {
  const rpc = vi.fn(async () => ({ data, error }));
  const getClient = vi.fn((): RpcLike => ({ rpc }));
  const deps: ParticipationDeps = { enabled, getClient };
  return { deps, rpc, getClient };
}

const applyInput = { userId: USER, campaignId: CAMPAIGN, quantity: 2, idempotencyKey: KEY, policyVersion: "p1" };

describe("실거래 스위치", () => {
  it("꺼져 있으면 입력과 상관없이 TRANSACTIONS_DISABLED(503), DB 연결을 만들지 않는다", async () => {
    const { deps, getClient, rpc } = fakeDeps({ ok: true }, null, false);
    const a = await applyParticipation(deps, { ...applyInput, quantity: -5 });
    const c = await cancelParticipation(deps, { userId: "x", orderId: "y", expectedVersion: 0 });
    for (const r of [a, c]) expect(r).toMatchObject({ ok: false, code: "TRANSACTIONS_DISABLED", status: 503 });
    expect(getClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("service.ts는 실거래 스위치(환경 변수 TRANSACTIONS_ENABLED)가 비어 있으면 꺼짐이고 서비스 연결을 만들지 않는다", async () => {
    vi.resetModules();
    vi.stubEnv("TRANSACTIONS_ENABLED", "");
    vi.doMock("server-only", () => ({}));
    const create = vi.fn(() => null);
    vi.doMock("@/lib/supabase/admin", () => ({ createSupabaseServiceClient: create }));
    const svc = await import("@/server/participations/service");
    expect((await svc.applyParticipation(applyInput)) as { code?: string }).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect((await svc.cancelParticipation({ userId: USER, orderId: ORDER, expectedVersion: 1 })) as { code?: string }).toMatchObject({
      code: "TRANSACTIONS_DISABLED",
    });
    expect(create).not.toHaveBeenCalled();
    const { transactionsEnabled } = await import("@/lib/env");
    expect(transactionsEnabled()).toBe(false);
    vi.unstubAllEnvs();
    vi.doUnmock("server-only");
    vi.doUnmock("@/lib/supabase/admin");
  });
});

describe("입력 검사(켜졌을 때, DB를 부르기 전)", () => {
  it.each([
    ["사용자 번호 형식", { userId: "nope" }, "INVALID_INPUT"],
    ["캠페인 번호 형식", { campaignId: "1" }, "INVALID_INPUT"],
    ["수량 0", { quantity: 0 }, "INVALID_QUANTITY"],
    ["수량 소수", { quantity: 1.5 }, "INVALID_QUANTITY"],
    ["요청 번호 짧음", { idempotencyKey: "short" }, "INVALID_INPUT"],
    ["정책 버전 빈 값", { policyVersion: "" }, "INVALID_INPUT"],
  ] as const)("신청: %s → %s", async (_n, patch, code) => {
    const { deps, rpc } = fakeDeps({});
    expect(await applyParticipation(deps, { ...applyInput, ...patch })).toMatchObject({ code });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["주문 번호 형식", { orderId: "x" }],
    ["version 0", { expectedVersion: 0 }],
    ["사유 501자", { reason: "가".repeat(501) }],
  ] as const)("취소: %s → INVALID_INPUT", async (_n, patch) => {
    const { deps, rpc } = fakeDeps({});
    expect(await cancelParticipation(deps, { userId: USER, orderId: ORDER, expectedVersion: 1, ...patch })).toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("DB 함수 호출과 결과", () => {
  it("신청: 인자 이름이 DB 함수와 같고, 성공 결과를 화면용 모양으로 바꾼다", async () => {
    const { deps, rpc } = fakeDeps({ ok: true, code: null, message: "신청을 받았습니다.", replay: false, detail: null, order: dbOrder });
    const r = await applyParticipation(deps, applyInput);
    expect(rpc).toHaveBeenCalledWith("participation_apply", {
      p_user_id: USER,
      p_campaign_id: CAMPAIGN,
      p_quantity: 2,
      p_idempotency_key: KEY,
      p_policy_version: "p1",
    });
    expect(r).toEqual({
      ok: true,
      replay: false,
      message: "신청을 받았습니다.",
      order: {
        id: ORDER,
        campaignId: CAMPAIGN,
        quantity: 2,
        totalKrw: 33000,
        orderStatus: "active",
        paymentStatus: "unpaid",
        expiresAt: "2026-12-10T00:00:00+00:00",
        version: 1,
      },
    });
  });

  it("취소: 사유 앞뒤 공백을 지우고 빈 사유는 null", async () => {
    const { deps, rpc } = fakeDeps({ ok: true, code: null, message: "취소했습니다.", replay: false, order: { ...dbOrder, order_status: "cancelled", version: 2 } });
    await cancelParticipation(deps, { userId: USER, orderId: ORDER, expectedVersion: 1, reason: "  " });
    expect(rpc).toHaveBeenLastCalledWith("participation_cancel", { p_user_id: USER, p_order_id: ORDER, p_expected_version: 1, p_reason: null });
    await cancelParticipation(deps, { userId: USER, orderId: ORDER, expectedVersion: 1, reason: " 일정 " });
    expect(rpc).toHaveBeenLastCalledWith("participation_cancel", { p_user_id: USER, p_order_id: ORDER, p_expected_version: 1, p_reason: "일정" });
  });

  it("실패 결과: 코드·상태·남은 수량 같은 detail을 그대로 전달", async () => {
    const { deps } = fakeDeps({ ok: false, code: "SOLD_OUT", message: "남은 수량은 1권입니다.", replay: false, detail: { remaining: 1 }, order: null });
    expect(await applyParticipation(deps, applyInput)).toEqual({
      ok: false,
      code: "SOLD_OUT",
      status: 409,
      message: "남은 수량은 1권입니다.",
      order: null,
      detail: { remaining: 1 },
    });
  });

  it("DB 오류·연결 없음·예외는 원문 없이 NOT_CONFIGURED", async () => {
    const secretish = { message: 'relation "x" does not exist', code: "42P01" };
    const a = await applyParticipation(fakeDeps(null, secretish).deps, applyInput);
    expect(a).toMatchObject({ ok: false, code: "NOT_CONFIGURED", status: 503 });
    expect(JSON.stringify(a)).not.toContain("relation");
    const none: ParticipationDeps = { enabled: true, getClient: () => null };
    expect(await applyParticipation(none, applyInput)).toMatchObject({ code: "NOT_CONFIGURED" });
    const throwing: ParticipationDeps = { enabled: true, getClient: () => ({ rpc: () => Promise.reject(new Error("boom")) }) };
    expect(await applyParticipation(throwing, applyInput)).toMatchObject({ code: "NOT_CONFIGURED" });
  });
});

describe("결과 모양 검사(성공으로 꾸미지 않음)", () => {
  it.each([
    ["null", null],
    ["ok 없음", { message: "x" }],
    ["성공인데 주문 없음", { ok: true, code: null, message: "x", order: null }],
    ["성공인데 코드 있음", { ok: true, code: "CONFLICT", message: "x", order: dbOrder }],
    ["모르는 코드", { ok: false, code: "HACKED", message: "x", order: null }],
    ["주문 금액이 글자", { ok: true, code: null, message: "x", order: { ...dbOrder, total_krw: "33000" } }],
  ] as const)("%s → NOT_CONFIGURED", (_n, raw) => {
    expect(parseParticipationResult(raw)).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
  });
});

describe("SQL과 TS 계약 맞춤", () => {
  it("migration이 돌려주는 오류 코드는 모두 DOMAIN_ERROR_CODES 안에 있다", () => {
    const codes = [...MIGRATION.matchAll(/participation_result\('([A-Z_]+)'/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(10);
    for (const c of new Set(codes)) expect(DOMAIN_ERROR_CODES as readonly string[], c).toContain(c);
  });

  it.each([
    ["participation_apply", ["p_user_id", "p_campaign_id", "p_quantity", "p_idempotency_key", "p_policy_version"]],
    ["participation_cancel", ["p_user_id", "p_order_id", "p_expected_version", "p_reason"]],
  ] as const)("%s 인자 이름과 순서가 서버 호출과 같다", (fn, expected) => {
    const m = MIGRATION.match(new RegExp(`create or replace function public\\.${fn}\\(([^)]*)\\)`));
    expect(m, fn).not.toBeNull();
    const names = m![1]!.split(",").map((p) => p.trim().split(/\s+/)[0]);
    expect(names).toEqual([...expected]);
  });

  it("migration은 정책 값을 채우지 않는다(insert는 id 한 줄뿐)", () => {
    expect(MIGRATION).toContain("insert into public.participation_policy (id) values (true);");
    expect(MIGRATION).not.toMatch(/update public\.participation_policy/);
  });
});
