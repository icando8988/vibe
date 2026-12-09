/**
 * R3 회원 환불 계좌(src/server/participations/refund-account-core.ts) + 회원용 반려 문장(admin-core rejectReport).
 * 키는 시험용 임의 키(실제 키 아님), 계좌 값은 가짜.
 */
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { parseKeyring, type KeyringResult } from "@/server/distribution/connections/crypto";
import { rejectReport } from "@/server/participations/admin-core";
import {
  checkRefundAccount,
  decryptRefundAccount,
  encryptRefundAccount,
  getRefundAccount,
  submitRefundAccount,
  type RefundAccountDeps,
} from "@/server/participations/refund-account-core";

const USER = "11111111-1111-4111-8111-111111111111";
const ORDER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const ADMIN = "55555555-5555-4555-8555-555555555555";
const k = () => randomBytes(32).toString("base64");
const ring = (raw: string) => {
  const r = parseKeyring(raw);
  if (r.status !== "ok") throw new Error("keyring");
  return r.keyring;
};
const K1 = k();
const K2 = k();
const R1 = ring(`v1:${K1}`);
const FAKE = { bankName: " 가짜은행 ", accountNumber: "000 1111-2222", holderName: "시험예금주" };
const PLAIN = { bank_name: "가짜은행", account_number: "0001111-2222", holder_name: "시험예금주" };

type Rpc = ReturnType<typeof vi.fn<(fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>>;
function mk(opts: { enabled?: boolean; keyring?: KeyringResult; data?: unknown; live?: boolean } = {}) {
  const rpc: Rpc = vi.fn(async () => ({
    data: opts.data ?? { ok: true, code: null, message: "환불 받을 계좌를 받았습니다.", replay: false, order: null, detail: { submitted_at: "2026-12-09T00:00:00Z" } },
    error: null,
  }));
  const deps: RefundAccountDeps = {
    enabled: opts.enabled ?? true,
    getClient: () => ({ rpc }),
    liveCheck: async () => opts.live ?? true,
    loadKeyring: () => opts.keyring ?? { status: "ok", keyring: R1 },
  };
  return { deps, rpc };
}

describe("입력 검사", () => {
  it("빈칸 정리, 계좌번호 빈칸 빼기", () => {
    expect(checkRefundAccount(FAKE)).toEqual({ ok: true, plain: PLAIN });
  });
  it.each([
    ["번호 짧음", { accountNumber: "12345" }],
    ["번호 글자", { accountNumber: "12a-4567" }],
    ["하이픈 두 개", { accountNumber: "123--4567" }],
    ["하이픈 시작", { accountNumber: "-1234567" }],
    ["은행 비어 있음", { bankName: "  " }],
    ["예금주 41자", { holderName: "가".repeat(41) }],
    ["숫자 아닌 형", { accountNumber: 12345678 }],
  ])("%s → 거절", (_n, patch) => {
    expect(checkRefundAccount({ ...FAKE, ...patch }).ok).toBe(false);
  });
});

describe("암호화·풀기", () => {
  it("왕복, 봉투에 원문 없음, 매번 다른 nonce", () => {
    const e1 = encryptRefundAccount(R1, ORDER, PLAIN);
    const e2 = encryptRefundAccount(R1, ORDER, PLAIN);
    expect(e1.nonce).not.toBe(e2.nonce);
    expect(e1).toMatchObject({ key_version: 1, aad_version: 1 });
    expect(e1.nonce).toMatch(/^[A-Za-z0-9+/]{16}$/);
    expect(e1.tag).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(JSON.stringify(e1)).not.toContain("0001111-2222");
    expect(decryptRefundAccount(R1, ORDER, e1)).toEqual(PLAIN);
  });
  it("다른 주문·다른 키·변조·aad 판 다름은 null", () => {
    const e = encryptRefundAccount(R1, ORDER, PLAIN);
    expect(decryptRefundAccount(R1, OTHER, e)).toBeNull();
    expect(decryptRefundAccount(ring(`v1:${K2}`), ORDER, e)).toBeNull();
    expect(decryptRefundAccount(ring(`v2:${K2}`), ORDER, e)).toBeNull();
    const flip = Buffer.from(e.ciphertext, "base64");
    flip[0] = flip[0]! ^ 1;
    expect(decryptRefundAccount(R1, ORDER, { ...e, ciphertext: flip.toString("base64") })).toBeNull();
    expect(decryptRefundAccount(R1, ORDER, { ...e, aad_version: 2 })).toBeNull();
  });
  it("키 교체 뒤에도 옛 판 봉투는 키링에 옛 키가 있으면 풀림", () => {
    const e = encryptRefundAccount(R1, ORDER, PLAIN);
    const rotated = ring(`v2:${K2},v1:${K1}`);
    expect(decryptRefundAccount(rotated, ORDER, e)).toEqual(PLAIN);
    expect(encryptRefundAccount(rotated, ORDER, PLAIN).key_version).toBe(2);
  });
});

describe("submitRefundAccount", () => {
  it("암호화한 봉투만 DB로, 인자 이름, 원문은 어떤 인자에도 없음", async () => {
    const m = mk();
    expect(await submitRefundAccount(m.deps, { userId: USER, orderId: ORDER, ...FAKE })).toMatchObject({ ok: true });
    const [fn, args] = m.rpc.mock.calls[0]!;
    expect(fn).toBe("participation_member_set_refund_account");
    expect(Object.keys(args).sort()).toEqual(["p_aad_version", "p_ciphertext", "p_key_version", "p_nonce", "p_order_id", "p_tag", "p_user_id"]);
    expect(JSON.stringify(args)).not.toContain("0001111-2222");
    expect(JSON.stringify(args)).not.toContain("가짜은행");
    expect(decryptRefundAccount(R1, ORDER, {
      key_version: args.p_key_version as number, aad_version: args.p_aad_version as number,
      ciphertext: args.p_ciphertext as string, nonce: args.p_nonce as string, tag: args.p_tag as string,
    })).toEqual(PLAIN);
  });
  it("꺼짐·DB 스위치 꺼짐·키링 없음·키링 잘못·입력 잘못이면 DB 안 부름(키링 문제는 NOT_CONFIGURED)", async () => {
    const cases: [Parameters<typeof mk>[0], string, Partial<typeof FAKE>][] = [
      [{ enabled: false }, "TRANSACTIONS_DISABLED", {}],
      [{ live: false }, "TRANSACTIONS_DISABLED", {}],
      [{ keyring: { status: "not_configured" } }, "NOT_CONFIGURED", {}],
      [{ keyring: { status: "invalid" } }, "NOT_CONFIGURED", {}],
      [{}, "INVALID_INPUT", { accountNumber: "12" }],
    ];
    for (const [o, code, patch] of cases) {
      const m = mk(o);
      expect(await submitRefundAccount(m.deps, { userId: USER, orderId: ORDER, ...FAKE, ...patch }), code).toMatchObject({ ok: false, code });
      expect(m.rpc.mock.calls.filter(([f]) => f !== "participation_live_enabled"), code).toHaveLength(0);
    }
    const m = mk();
    expect(await submitRefundAccount(m.deps, { userId: "x", orderId: ORDER, ...FAKE })).toMatchObject({ code: "INVALID_INPUT" });
  });
  it("DB 거절은 그대로(오류 문장에 원문 없음)", async () => {
    const m = mk({ data: { ok: false, code: "CONFLICT", message: "환불 송금을 시작해 계좌를 바꿀 수 없습니다. 문의해 주세요.", replay: false, order: null, detail: null } });
    const out = await submitRefundAccount(m.deps, { userId: USER, orderId: ORDER, ...FAKE });
    expect(out).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(JSON.stringify(out)).not.toContain("0001111-2222");
  });
});

describe("getRefundAccount(관리자)", () => {
  it("봉투를 풀어 account로, 봉투 자체는 돌려주지 않음", async () => {
    const env = encryptRefundAccount(R1, ORDER, PLAIN);
    const m = mk({ data: { ok: true, code: null, message: "환불 계좌입니다.", replay: false, order: null,
      detail: { submitted: true, submitted_at: "2026-12-09T00:00:00Z", refund_status: "requested", envelope: env } } });
    const out = await getRefundAccount(m.deps, { actorId: ADMIN, orderId: ORDER });
    expect(out).toMatchObject({ ok: true, detail: { submitted: true, refund_status: "requested", account: PLAIN } });
    expect(JSON.stringify(out)).not.toContain(env.ciphertext);
    expect(m.rpc).toHaveBeenLastCalledWith("participation_admin_get_refund_account", { p_actor_id: ADMIN, p_order_id: ORDER });
  });
  it("안 적었으면 그대로, 못 풀면 NOT_CONFIGURED 안내, 봉투 모양 이상도 NOT_CONFIGURED", async () => {
    const none = mk({ data: { ok: true, code: null, message: "아직", replay: false, order: null, detail: { submitted: false, refund_status: "requested" } } });
    expect(await getRefundAccount(none.deps, { actorId: ADMIN, orderId: ORDER })).toMatchObject({ ok: true, detail: { submitted: false } });
    const env = encryptRefundAccount(R1, OTHER, PLAIN); // 다른 주문에 묶인 봉투
    const bad = mk({ data: { ok: true, code: null, message: "x", replay: false, order: null, detail: { submitted: true, envelope: env } } });
    expect(await getRefundAccount(bad.deps, { actorId: ADMIN, orderId: ORDER })).toMatchObject({ ok: false, code: "NOT_CONFIGURED", message: expect.stringContaining("다시 적어") });
    const shape = mk({ data: { ok: true, code: null, message: "x", replay: false, order: null, detail: { submitted: true, envelope: { key_version: "1" } } } });
    expect(await getRefundAccount(shape.deps, { actorId: ADMIN, orderId: ORDER })).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
    const fb = mk({ data: { ok: false, code: "FORBIDDEN", message: "승인된 관리자만 볼 수 있습니다.", replay: false, order: null, detail: null } });
    expect(await getRefundAccount(fb.deps, { actorId: ADMIN, orderId: ORDER })).toMatchObject({ ok: false, code: "FORBIDDEN" });
  });
});

describe("rejectReport 회원용 문장(R3)", () => {
  const target = { actorId: ADMIN, orderId: ORDER, expectedVersion: 2 };
  it("있으면 p_member_message로, 없으면 인자 자체를 안 보냄(R3 DB 적용 전 호환), 301자 거절", async () => {
    const m = mk({ data: { ok: true, code: null, message: "반려", replay: false, order: null, detail: null } });
    await rejectReport(m.deps, { ...target, reason: "내부", memberMessage: " 들어온 돈이 없어요 " });
    expect(m.rpc).toHaveBeenLastCalledWith("participation_admin_reject_report", {
      p_actor_id: ADMIN, p_order_id: ORDER, p_expected_version: 2, p_reason: "내부", p_member_message: "들어온 돈이 없어요",
    });
    await rejectReport(m.deps, { ...target, reason: "내부", memberMessage: "  " });
    expect(m.rpc).toHaveBeenLastCalledWith("participation_admin_reject_report", { p_actor_id: ADMIN, p_order_id: ORDER, p_expected_version: 2, p_reason: "내부" });
    const n = m.rpc.mock.calls.length;
    expect(await rejectReport(m.deps, { ...target, reason: "내부", memberMessage: "x".repeat(301) })).toMatchObject({ code: "INVALID_INPUT" });
    expect(m.rpc.mock.calls.length).toBe(n);
  });
});
