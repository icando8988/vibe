/**
 * 전송 확인 대기(Resend R3 보류) 관리자 서버 계약(12-12, Codex-master msg_e1a6e4cfac27).
 * listResendHolds·resolveResendHold가 DB 함수 notification_outbox_admin_resend_holds·_resolve_hold를 정해진 인자로만 부르는지,
 * 스위치 꺼짐·틀린 값이면 DB를 부르지 않는지 본다.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { listResendHolds, NOT_DELIVERED_ACK, resolveResendHold } from "@/server/notifications/outbox-core";
import type { ParticipationDeps, RpcLike } from "@/server/participations/core";

const ACTOR = "00000000-0000-4000-8000-00000000ad01";
const ITEM = "00000000-0000-4000-8000-0000000000e1";
const OK = { ok: true, code: null, message: "", replay: false, order: null, detail: { items: [] } };

function fakeDeps(data: unknown = OK, enabled = true) {
  const rpc = vi.fn(async () => ({ data, error: null }));
  const getClient = vi.fn((): RpcLike => ({ rpc }));
  const deps: ParticipationDeps = { enabled, getClient };
  return { deps, rpc, getClient };
}

describe("전송 확인 대기 서버 계약", () => {
  it("DB 함수 이름·인자가 migration과 같다", () => {
    const sql = readFileSync("supabase/migrations/20261212110000_notification_sender.sql", "utf8");
    expect(sql).toContain("create or replace function public.notification_outbox_admin_resend_holds(p_actor_id uuid)");
    expect(sql).toMatch(/function public\.notification_outbox_admin_resolve_hold\(\s*p_actor_id uuid, p_id uuid, p_decision text, p_reason text, p_ack text\)/);
    expect(sql).toContain(`p_ack is distinct from '${NOT_DELIVERED_ACK}'`);
  });

  it("목록: 승인 관리자 id만 넘긴다", async () => {
    const { deps, rpc } = fakeDeps();
    expect(await listResendHolds(deps, { actorId: ACTOR })).toMatchObject({ ok: true });
    expect(rpc).toHaveBeenCalledWith("notification_outbox_admin_resend_holds", { p_actor_id: ACTOR });
  });

  it("받음 확인: 사유는 앞뒤 공백 제거, 확인 문구는 보내지 않는다(null)", async () => {
    const { deps, rpc } = fakeDeps();
    await resolveResendHold(deps, { actorId: ACTOR, id: ITEM, decision: "delivered", reason: "  전화로 받음 확인  ", ack: NOT_DELIVERED_ACK });
    expect(rpc).toHaveBeenCalledWith("notification_outbox_admin_resolve_hold", { p_actor_id: ACTOR, p_id: ITEM, p_decision: "delivered", p_reason: "전화로 받음 확인", p_ack: null });
  });

  it("받지 못함 확인: 확인 문구가 정확할 때만 DB를 부르고 그대로 넘긴다", async () => {
    const { deps, rpc } = fakeDeps();
    await resolveResendHold(deps, { actorId: ACTOR, id: ITEM, decision: "resend", reason: "못 받았다고 함", ack: NOT_DELIVERED_ACK });
    expect(rpc).toHaveBeenCalledWith("notification_outbox_admin_resolve_hold", { p_actor_id: ACTOR, p_id: ITEM, p_decision: "resend", p_reason: "못 받았다고 함", p_ack: "NOT_DELIVERED_CHECKED" });
    for (const ack of [null, undefined, "", "on", "not_delivered_checked", "NOT_DELIVERED_CHECKED "]) {
      const t = fakeDeps();
      expect(await resolveResendHold(t.deps, { actorId: ACTOR, id: ITEM, decision: "resend", reason: "r", ack })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
      expect(t.getClient).not.toHaveBeenCalled();
    }
  });

  it("틀린 값(결정·id·사유)과 스위치 꺼짐은 DB를 부르지 않는다", async () => {
    const bad: Parameters<typeof resolveResendHold>[1][] = [
      { actorId: ACTOR, id: ITEM, decision: "retry", reason: "r" },
      { actorId: ACTOR, id: ITEM, decision: "", reason: "r" },
      { actorId: "x", id: ITEM, decision: "delivered", reason: "r" },
      { actorId: ACTOR, id: "x", decision: "delivered", reason: "r" },
      { actorId: ACTOR, id: ITEM, decision: "delivered", reason: "   " },
      { actorId: ACTOR, id: ITEM, decision: "delivered", reason: "가".repeat(501) },
    ];
    for (const input of bad) {
      const t = fakeDeps();
      expect(await resolveResendHold(t.deps, input)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
      expect(t.getClient).not.toHaveBeenCalled();
    }
    const t = fakeDeps();
    expect(await listResendHolds(t.deps, { actorId: "x" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    const off = fakeDeps(OK, false);
    expect(await listResendHolds(off.deps, { actorId: ACTOR })).toMatchObject({ ok: false, code: "TRANSACTIONS_DISABLED" });
    expect(await resolveResendHold(off.deps, { actorId: ACTOR, id: ITEM, decision: "delivered", reason: "r" })).toMatchObject({ ok: false, code: "TRANSACTIONS_DISABLED" });
    expect(off.getClient).not.toHaveBeenCalled();
    expect(t.getClient).not.toHaveBeenCalled();
  });

  it("DB 결과는 공통 해석을 거친다(FORBIDDEN·INVALID_TRANSITION 문장 그대로)", async () => {
    const { deps } = fakeDeps({ ok: false, code: "INVALID_TRANSITION", message: "확인을 기다리는 알림이 아닙니다.", replay: false, order: null, detail: null });
    expect(await resolveResendHold(deps, { actorId: ACTOR, id: ITEM, decision: "delivered", reason: "r" })).toMatchObject({ ok: false, code: "INVALID_TRANSITION", message: "확인을 기다리는 알림이 아닙니다." });
  });
});
