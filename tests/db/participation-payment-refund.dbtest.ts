/**
 * F04 수동 입금 확인·관리자 입금·환불·목표 미달 전액 환불 (20261209150000_participation_payment_refund.sql).
 * 정책 값은 R3가 채운 결정 값(DEC-002·003)을 쓴다. 앱 실거래 스위치는 그대로 꺼짐(이 시험은 DB 함수만).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PARTICIPATION_POLICY as P } from "@/lib/domain/participation-policy";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;
const U = {
  ADMIN: "00000000-0000-4000-8000-00000000ad01",
  HALF: "00000000-0000-4000-8000-00000000ad02", // admin 역할은 있으나 approved 아님
  A: "00000000-0000-4000-8000-0000000000a1",
  B: "00000000-0000-4000-8000-0000000000b2",
} as const;

interface OrderOut {
  id: string;
  quantity: number;
  total_krw: number;
  order_status: string;
  payment_status: string;
  version: number;
}
interface Res {
  ok: boolean;
  code: string | null;
  message: string;
  replay: boolean;
  detail: Record<string, unknown> | null;
  order: OrderOut | null;
}

let keySeq = 0;
const newKey = () => `f04-key-${String(++keySeq).padStart(12, "0")}`;
let bookId = "";

async function svc(fn: string, params: unknown[]): Promise<Res> {
  const ph = params.map((_, i) => `$${i + 1}`).join(", ");
  await db.exec("begin");
  try {
    await db.exec("set local role service_role");
    const r = await db.query(`select public.${fn}(${ph}) r`, params);
    await db.exec("commit");
    return r.rows[0]!.r as Res;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const apply = (u: string, c: string, q: number) => svc("participation_apply", [u, c, q, newKey(), P.version]);
const report = (u: string, o: OrderOut | string, v?: number, note: string | null = null) =>
  typeof o === "string" ? svc("participation_report_payment", [u, o, v, note]) : svc("participation_report_payment", [u, o.id, v ?? o.version, note]);
const verify = (actor: string, id: string, v: number, received: number, ref: string | null = "대사-1") =>
  svc("participation_admin_verify_payment", [actor, id, v, received, ref]);
const reject = (actor: string, id: string, v: number, reason: string | null = "입금 내역 없음") =>
  svc("participation_admin_reject_report", [actor, id, v, reason]);
const adminCancel = (actor: string, id: string, v: number, reason: string | null = "관리자 취소") =>
  svc("participation_admin_cancel_order", [actor, id, v, reason]);
const refundStep = (actor: string, id: string, v: number, step: string, payout: string | null = null, note: string | null = null) =>
  svc("participation_admin_refund_step", [actor, id, v, step, payout, note]);
const shortfall = (actor: string, c: string, reason: string | null = "목표 미달") => svc("participation_admin_close_shortfall", [actor, c, reason]);

async function one(sql: string, params: unknown[] = []): Promise<Record<string, unknown>> {
  return (await run(db, null, null, sql, params)).rows[0] ?? {};
}
const count = async (sql: string, params: unknown[] = []) => Number((await one(sql, params)).n);
const orderRow = (id: string) =>
  one("select order_status, payment_status, refund_status, inventory_released_at is not null released, version from public.orders where id = $1", [id]);

async function newCampaign(o: { price?: number; shipping?: number; minGoal?: number; maxQty?: number } = {}): Promise<string> {
  const r = await db.query(
    `insert into public.campaigns (book_id, channel, unit_price_krw, shipping_fee_krw, max_qty, min_goal_qty, opens_at, closes_at,
       review_status, recruitment_status)
     values ($1, 'direct', $2, $3, $4, $5, now() - interval '1 hour', now() + interval '10 days', 'approved', 'open') returning id`,
    [bookId, o.price ?? 15000, o.shipping ?? 3000, o.maxQty ?? 100, o.minGoal ?? 10],
  );
  return String(r.rows[0]!.id);
}

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${U.ADMIN}', now()), ('${U.HALF}', now()), ('${U.A}', now()), ('${U.B}', now());
     update public.profiles set approval_status = 'approved', display_name = '운영자' where id = '${U.ADMIN}';
     update public.profiles set approval_status = 'active' where id in ('${U.HALF}', '${U.A}', '${U.B}');
     update public.profiles set display_name = '회원A' where id = '${U.A}';
     insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin'), ('${U.HALF}', 'admin');`,
  );
  const p = await db.query(`insert into public.projects (slug, title, publication_status) values ('f04', 'F04', 'published') returning id`);
  const b = await db.query(
    `insert into public.books (project_id, slug, title, format, publication_status) values ($1, 'f04-print', '책', 'print', 'published') returning id`,
    [p.rows[0]!.id],
  );
  bookId = String(b.rows[0]!.id);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("권한", () => {
  const API = [
    "public.participation_report_payment(uuid, uuid, integer, text)",
    "public.participation_admin_verify_payment(uuid, uuid, integer, bigint, text)",
    // R3(20261209210000)가 회원용 문장 인자를 더함(기본값 null, 옛 4개 인자 호출도 동작)
    "public.participation_admin_reject_report(uuid, uuid, integer, text, text)",
    "public.participation_admin_cancel_order(uuid, uuid, integer, text)",
    "public.participation_admin_refund_step(uuid, uuid, integer, text, text, text)",
    "public.participation_admin_close_shortfall(uuid, uuid, text)",
    "public.participation_admin_list_orders(uuid, uuid)",
  ];
  const HELPERS = [
    "public.participation_actor_is_admin(uuid)",
    "public.participation_received_krw(uuid)",
    "public.participation_admin_cancel_core(uuid, public.orders, text, text)",
    "public.participation_lock_order(uuid)",
  ];

  it("API 7개는 service_role만, 도움 함수 4개는 아무도 실행 못 함", async () => {
    for (const fn of API) {
      for (const role of ["anon", "authenticated"]) {
        expect((await one("select has_function_privilege($1, $2, 'EXECUTE') v", [role, fn])).v, `${role} ${fn}`).toBe(false);
      }
      expect((await one("select has_function_privilege('service_role', $1, 'EXECUTE') v", [fn])).v, fn).toBe(true);
    }
    for (const fn of HELPERS) {
      for (const role of ["anon", "authenticated", "service_role"]) {
        expect((await one("select has_function_privilege($1, $2, 'EXECUTE') v", [role, fn])).v, `${role} ${fn}`).toBe(false);
      }
    }
  });

  it("API는 SECURITY DEFINER + 빈 search_path", async () => {
    const r = await run(
      db,
      null,
      null,
      `select proname, prosecdef, proconfig from pg_proc where pronamespace = 'public'::regnamespace
         and proname in ('participation_report_payment', 'participation_admin_verify_payment', 'participation_admin_reject_report',
           'participation_admin_cancel_order', 'participation_admin_refund_step', 'participation_admin_close_shortfall',
           'participation_admin_list_orders')`,
    );
    expect(r.rows).toHaveLength(7);
    for (const row of r.rows) {
      expect(row.prosecdef, String(row.proname)).toBe(true);
      expect(row.proconfig, String(row.proname)).toEqual(['search_path=""']);
    }
  });

  it("주문·입금·환불 표: service_role 쓰기 전부 회수, 읽기 유지", async () => {
    for (const t of ["orders", "payment_records", "refunds"]) {
      for (const p of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
        expect((await one("select has_table_privilege('service_role', $1, $2) v", [`public.${t}`, p])).v, `${t} ${p}`).toBe(false);
      }
      expect((await one("select has_table_privilege('service_role', $1, 'SELECT') v", [`public.${t}`])).v, t).toBe(true);
    }
    expect((await run(db, "service_role", null, "update public.refunds set status = 'completed'")).code).toBe("42501");
    expect((await run(db, "service_role", null, "insert into public.payment_records (order_id, expected_krw, status) values (gen_random_uuid(), 1, 'reported')")).code).toBe("42501");
  });

  it("authenticated가 관리자 함수를 직접 부르면 42501", async () => {
    const r = await run(db, "authenticated", U.ADMIN, "select public.participation_admin_list_orders($1, $2)", [U.ADMIN, U.ADMIN]);
    expect(r.code).toBe("42501");
  });

  it("승인 안 된 관리자·일반 회원은 관리자 함수에서 FORBIDDEN", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    for (const actor of [U.HALF, U.A]) {
      expect((await verify(actor, a.order!.id, 1, 18000)).code, actor).toBe("FORBIDDEN");
      expect((await adminCancel(actor, a.order!.id, 1)).code, actor).toBe("FORBIDDEN");
      expect((await shortfall(actor, c)).code, actor).toBe("FORBIDDEN");
      expect((await svc("participation_admin_list_orders", [actor, c])).code, actor).toBe("FORBIDDEN");
    }
  });
});

describe("회원 입금 확인 요청", () => {
  it("요청: reported, 입금 기록(기대액 = 주문 금액), version +1, 감사 1줄, 다시 보내면 replay", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 2);
    const r = await report(U.A, a.order!, undefined, " 홍길동 이름으로 보냈어요 ");
    expect(r).toMatchObject({ ok: true, order: { payment_status: "reported", version: 2 } });
    expect(await one("select expected_krw, status, member_note from public.payment_records where order_id = $1", [a.order!.id])).toEqual({
      expected_krw: 33000,
      status: "reported",
      member_note: "홍길동 이름으로 보냈어요",
    });
    expect((await report(U.A, a.order!.id, 1)).replay).toBe(true);
    expect(await count("select count(*) n from public.payment_records where order_id = $1", [a.order!.id])).toBe(1);
    expect(await count("select count(*) n from public.audit_events where action = 'payment.report' and target_id = $1", [a.order!.id])).toBe(1);
  });

  it("넘길 점 1: 만료 시각이 지난 주문은 먼저 정리되고 INVALID_TRANSITION", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await exec(db, "update public.orders set expires_at = now() - interval '1 second' where id = $1", [a.order!.id]);
    const r = await report(U.A, a.order!.id, 2);
    expect(r.code).toBe("INVALID_TRANSITION");
    expect(await orderRow(a.order!.id)).toMatchObject({ order_status: "expired", payment_status: "unpaid", released: true });
    expect(await count("select count(*) n from public.payment_records where order_id = $1", [a.order!.id])).toBe(0);
  });

  it("경계: expires_at = 지금이면 만료로 거절, 지금 + 1초면 받는다", async () => {
    const at = async (sec: number) => {
      const c = await newCampaign();
      const a = await apply(U.A, c, 1);
      await db.exec("begin");
      try {
        await db.query("update public.orders set expires_at = now() + make_interval(secs => $2::int) where id = $1", [a.order!.id, sec]);
        await db.exec("set local role service_role");
        const r = (await db.query("select public.participation_report_payment($1, $2, 2, null) r", [U.A, a.order!.id])).rows[0]!.r as Res;
        return r.ok ? "ok" : r.code;
      } finally {
        await db.exec("rollback");
      }
    };
    expect(await at(0)).toBe("INVALID_TRANSITION");
    expect(await at(1)).toBe("ok");
  });

  it("남의 주문 FORBIDDEN, 옛 version CONFLICT, 메모 200자 넘으면 INVALID_INPUT", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    expect((await report(U.B, a.order!.id, 1)).code).toBe("FORBIDDEN");
    expect((await report(U.A, a.order!.id, 9)).code).toBe("CONFLICT");
    expect((await report(U.A, a.order!.id, 1, "가".repeat(201))).code).toBe("INVALID_INPUT");
  });
});

describe("관리자 입금 확인", () => {
  it("금액이 같으면 verified(확인자·시각 기록), 감사 1줄", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await report(U.A, a.order!);
    const r = await verify(U.ADMIN, a.order!.id, 2, 18000);
    expect(r).toMatchObject({ ok: true, order: { payment_status: "verified", version: 3 }, detail: { payment_record_status: "verified" } });
    expect(
      await one("select received_krw, verified_by, verified_at is not null at from public.payment_records where order_id = $1 and status = 'verified'", [a.order!.id]),
    ).toEqual({ received_krw: 18000, verified_by: U.ADMIN, at: true });
    expect(await count("select count(*) n from public.audit_events where action = 'payment.verified' and target_id = $1", [a.order!.id])).toBe(1);
  });

  it("R2 가: 모자라게 들어오면 mismatch, 나머지가 더 들어와 합계가 맞으면 verified(입금 기록 2건)", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    expect((await verify(U.ADMIN, a.order!.id, 1, 10000)).order?.payment_status).toBe("mismatch");
    const second = await verify(U.ADMIN, a.order!.id, 2, 8000);
    expect(second).toMatchObject({ order: { payment_status: "verified" }, detail: { received_total_krw: 18000 } });
    expect(await count("select count(*) n from public.payment_records where order_id = $1", [a.order!.id])).toBe(2);
    expect((await verify(U.ADMIN, a.order!.id, 3, 18000)).code).toBe("INVALID_TRANSITION");
  });

  it("만료된 주문에 늦게 온 돈은 mismatch로만(M05)", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await exec(db, "update public.orders set expires_at = now() - interval '1 second' where id = $1", [a.order!.id]);
    await svc("participation_expire_due", []);
    const r = await verify(U.ADMIN, a.order!.id, 3, 18000);
    expect(r.order).toMatchObject({ order_status: "expired", payment_status: "mismatch" });
  });

  it("목표 첫 달성(입금 확인 수량)을 한 번만 기록", async () => {
    const c = await newCampaign({ minGoal: 3 });
    const a = await apply(U.A, c, 2);
    const b = await apply(U.B, c, 2);
    await verify(U.ADMIN, a.order!.id, 1, 33000);
    expect((await one("select goal_first_reached_at from public.campaigns where id = $1", [c])).goal_first_reached_at).toBeNull();
    await verify(U.ADMIN, b.order!.id, 1, 33000);
    const first = (await one("select goal_first_reached_at from public.campaigns where id = $1", [c])).goal_first_reached_at;
    expect(first).not.toBeNull();
    const c2 = await apply(U.A, c, 1);
    await verify(U.ADMIN, c2.order!.id, 1, 18000);
    expect((await one("select goal_first_reached_at from public.campaigns where id = $1", [c])).goal_first_reached_at).toEqual(first);
    expect(await count("select count(*) n from public.audit_events where action = 'campaign.goal_reached' and target_id = $1", [c])).toBe(1);
  });

  it("금액 범위 밖·옛 version·없는 주문", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    expect((await verify(U.ADMIN, a.order!.id, 1, -1)).code).toBe("INVALID_AMOUNT");
    expect((await verify(U.ADMIN, a.order!.id, 1, 100_000_001)).code).toBe("INVALID_AMOUNT");
    expect((await verify(U.ADMIN, a.order!.id, 5, 18000)).code).toBe("CONFLICT");
    expect((await verify(U.ADMIN, "00000000-0000-4000-8000-00000000dead", 1, 18000)).code).toBe("FORBIDDEN");
    expect((await verify(U.ADMIN, a.order!.id, 1, 18000, "가".repeat(101))).code).toBe("INVALID_INPUT");
  });
});

describe("관리자 '입금 내역 없음'(넘길 점 3)", () => {
  it("진행 중 주문: unpaid로 되돌리고 입금 기록은 rejected", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await report(U.A, a.order!);
    const r = await reject(U.ADMIN, a.order!.id, 2);
    expect(r.order).toMatchObject({ order_status: "active", payment_status: "unpaid", version: 3 });
    expect((await one("select status from public.payment_records where order_id = $1", [a.order!.id])).status).toBe("rejected");
  });

  it("취소 요청 주문: 되돌리지 않고 바로 취소(재고 복원), 멈춘 상태가 남지 않는다", async () => {
    const c = await newCampaign({ maxQty: 1, minGoal: 1 });
    const a = await apply(U.A, c, 1);
    await report(U.A, a.order!);
    await svc("participation_cancel", [U.A, a.order!.id, 2, null]);
    expect((await orderRow(a.order!.id)).order_status).toBe("cancellation_requested");
    const r = await reject(U.ADMIN, a.order!.id, 3);
    expect(r.order).toMatchObject({ order_status: "cancelled", payment_status: "unpaid" });
    expect((await orderRow(a.order!.id)).released).toBe(true);
    expect((await apply(U.B, c, 1)).ok).toBe(true);
  });

  it("확인 요청이 아니면 INVALID_TRANSITION, 사유 없으면 INVALID_INPUT", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    expect((await reject(U.ADMIN, a.order!.id, 1)).code).toBe("INVALID_TRANSITION");
    expect((await reject(U.ADMIN, a.order!.id, 1, "  ")).code).toBe("INVALID_INPUT");
  });
});

describe("관리자 취소와 환불", () => {
  it("미입금: 취소 + 재고 복원, 환불 없음", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    const r = await adminCancel(U.ADMIN, a.order!.id, 1);
    expect(r.order).toMatchObject({ order_status: "cancelled", payment_status: "unpaid" });
    expect(await orderRow(a.order!.id)).toMatchObject({ refund_status: "none", released: true });
    expect(await count("select count(*) n from public.refunds where order_id = $1", [a.order!.id])).toBe(0);
  });

  it("입금 확인 요청(reported)은 먼저 확인·반려하라고 CONFLICT", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await report(U.A, a.order!);
    const r = await adminCancel(U.ADMIN, a.order!.id, 2);
    expect(r.code).toBe("CONFLICT");
    expect(r.message).toContain("입금 확인 요청이 있습니다");
    expect(await orderRow(a.order!.id)).toMatchObject({ order_status: "active", payment_status: "reported", released: false });
  });

  it("입금 확인 → 회원 취소 요청 → 관리자 취소: 전액 환불 접수 → 처리 → 완료(지급 참조 필수)", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 2);
    await verify(U.ADMIN, a.order!.id, 1, 33000);
    expect((await svc("participation_cancel", [U.A, a.order!.id, 2, "못 가요"])).order?.order_status).toBe("cancellation_requested");
    const cancel = await adminCancel(U.ADMIN, a.order!.id, 3);
    expect(cancel.order).toMatchObject({ order_status: "cancelled", payment_status: "verified" });
    expect(await one("select amount_krw, status from public.refunds where order_id = $1", [a.order!.id])).toEqual({ amount_krw: 33000, status: "requested" });
    expect(await orderRow(a.order!.id)).toMatchObject({ refund_status: "requested", released: true });

    expect((await refundStep(U.ADMIN, a.order!.id, 4, "complete", "지급-1")).code).toBe("INVALID_TRANSITION");
    expect((await refundStep(U.ADMIN, a.order!.id, 4, "start")).order?.version).toBe(5);
    expect((await refundStep(U.ADMIN, a.order!.id, 5, "complete")).code).toBe("INVALID_INPUT");
    const done = await refundStep(U.ADMIN, a.order!.id, 5, "complete", "지급-1");
    expect(done).toMatchObject({ ok: true, detail: { amount_krw: 33000 } });
    expect(await one("select status, payout_ref, processed_by from public.refunds where order_id = $1", [a.order!.id])).toEqual({
      status: "completed",
      payout_ref: "지급-1",
      processed_by: U.ADMIN,
    });
    expect((await orderRow(a.order!.id)).refund_status).toBe("completed");
    expect((await refundStep(U.ADMIN, a.order!.id, 6, "complete", "지급-2")).code).toBe("INVALID_TRANSITION");
    expect(await count("select count(*) n from public.audit_events where action like 'refund.%' and target_id = $1", [a.order!.id])).toBe(2);
  });

  it("환불 반려는 사유 필수, 반려 뒤 진행 중 환불 없음", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await verify(U.ADMIN, a.order!.id, 1, 18000);
    await adminCancel(U.ADMIN, a.order!.id, 2);
    expect((await refundStep(U.ADMIN, a.order!.id, 3, "reject")).code).toBe("INVALID_INPUT");
    expect((await refundStep(U.ADMIN, a.order!.id, 3, "reject", null, "이미 현금으로 돌려드림")).order).toBeTruthy();
    expect((await orderRow(a.order!.id)).refund_status).toBe("rejected");
    expect((await refundStep(U.ADMIN, a.order!.id, 4, "start")).code).toBe("INVALID_TRANSITION");
  });

  it("더 보낸 돈(mismatch)도 받은 돈 전부를 환불", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await verify(U.ADMIN, a.order!.id, 1, 40000);
    await adminCancel(U.ADMIN, a.order!.id, 2);
    expect((await one("select amount_krw from public.refunds where order_id = $1", [a.order!.id])).amount_krw).toBe(40000);
  });

  it("만료 뒤 늦게 온 돈: 관리자 취소 함수로 환불만 접수", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await exec(db, "update public.orders set expires_at = now() - interval '1 second' where id = $1", [a.order!.id]);
    await svc("participation_expire_due", []);
    await verify(U.ADMIN, a.order!.id, 3, 18000);
    const r = await adminCancel(U.ADMIN, a.order!.id, 4);
    expect(r).toMatchObject({ ok: true, order: { order_status: "expired", payment_status: "mismatch" } });
    expect(await one("select amount_krw, status from public.refunds where order_id = $1", [a.order!.id])).toEqual({ amount_krw: 18000, status: "requested" });
  });

  it("누적 환불이 받은 돈을 넘으면 완료하지 않는다(방어 검사: 소유자가 금액을 부풀린 경우)", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await verify(U.ADMIN, a.order!.id, 1, 18000);
    await adminCancel(U.ADMIN, a.order!.id, 2);
    // 보호 트리거(R2 라)가 금액 바꾸기를 막으므로 이 방어 시험에서만 잠시 끈다.
    await exec(db, `alter table public.refunds disable trigger refunds_guard;
      update public.refunds set amount_krw = 20000 where order_id = '${a.order!.id}';
      alter table public.refunds enable trigger refunds_guard;`);
    await refundStep(U.ADMIN, a.order!.id, 3, "start");
    expect((await refundStep(U.ADMIN, a.order!.id, 4, "complete", "지급-9")).code).toBe("INVALID_AMOUNT");
    expect((await orderRow(a.order!.id)).refund_status).toBe("processing");
  });

  it("주문당 진행 중 환불은 하나(부분 유일 색인), 받은 돈을 넘는 환불은 넣을 때 막힘", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await verify(U.ADMIN, a.order!.id, 1, 18000);
    await adminCancel(U.ADMIN, a.order!.id, 2);
    // R5(20261209170000)부터 넣을 때 금액 트리거가 색인보다 먼저 본다: 18,000 접수 중 + 1원 > 받은 돈 → 23514
    const r = await run(db, null, null, "insert into public.refunds (order_id, amount_krw) values ($1, 1)", [a.order!.id]);
    expect(r.code).toBe("23514");
    // 받은 돈이 넉넉해도 진행 중 환불은 하나(색인 refunds_one_active_per_order) → 23505
    await exec(db, `insert into public.payment_records (order_id, expected_krw, received_krw, status, verified_by, verified_at)
      values ('${a.order!.id}', 18000, 5000, 'mismatch', '${U.ADMIN}', now())`);
    const r2 = await run(db, null, null, "insert into public.refunds (order_id, amount_krw) values ($1, 1)", [a.order!.id]);
    expect(r2.code).toBe("23505");
  });
});

describe("목표 미달 전액 환불(결정 8)", () => {
  async function setup() {
    const c = await newCampaign({ minGoal: 5 });
    const paid = await apply(U.A, c, 2);
    await verify(U.ADMIN, paid.order!.id, 1, 33000);
    const unpaid = await apply(U.B, c, 1);
    const reported = await apply(U.A, c, 1);
    await report(U.A, reported.order!);
    return { c, paid: paid.order!.id, unpaid: unpaid.order!.id, reported: reported.order!.id };
  }

  it("모집이 끝나기 전에는 CONFLICT(확인 요청 없는 캠페인)", async () => {
    const c = await newCampaign({ minGoal: 5 });
    const paid = await apply(U.A, c, 1);
    await verify(U.ADMIN, paid.order!.id, 1, 18000);
    const r = await shortfall(U.ADMIN, c);
    expect(r.code).toBe("CONFLICT");
    expect(r.message).toContain("아직 끝나지 않았습니다");
    expect((await orderRow(paid.order!.id)).order_status).toBe("active");
  });

  it("R2 다: 확인 요청이 남아 있으면 아무것도 바꾸지 않고 CONFLICT(남은 건수)", async () => {
    const { c, paid, unpaid, reported } = await setup();
    await exec(db, "update public.campaigns set closes_at = now() - interval '1 second', opens_at = now() - interval '2 hours' where id = $1", [c]);
    const r = await shortfall(U.ADMIN, c);
    expect(r).toMatchObject({ ok: false, code: "CONFLICT", detail: { awaiting_payment_check: 1, verified_qty: 2, min_goal_qty: 5 } });
    expect((await one("select recruitment_status from public.campaigns where id = $1", [c])).recruitment_status).toBe("open");
    for (const id of [paid, unpaid, reported]) expect((await orderRow(id)).order_status).toBe("active");
    expect(await count("select count(*) n from public.refunds r join public.orders o on o.id = r.order_id where o.campaign_id = $1", [c])).toBe(0);
  });

  it("검수 장면: 목표 3, 확인 2 + 요청 1이면 멈추고, 요청을 확인해 목표를 채우면 미달 처리는 CONFLICT(달성)", async () => {
    const c = await newCampaign({ minGoal: 3 });
    const a = await apply(U.A, c, 2);
    await verify(U.ADMIN, a.order!.id, 1, 33000);
    const b = await apply(U.B, c, 1);
    await report(U.B, b.order!);
    await exec(db, "update public.campaigns set recruitment_status = 'closed' where id = $1", [c]);
    expect((await shortfall(U.ADMIN, c)).code).toBe("CONFLICT");
    await verify(U.ADMIN, b.order!.id, 2, 18000);
    const r = await shortfall(U.ADMIN, c);
    expect(r.code).toBe("CONFLICT");
    expect(r.message).toContain("목표를 달성");
    expect((await one("select recruitment_status from public.campaigns where id = $1", [c])).recruitment_status).toBe("closed");
  });

  it("마감 뒤(요청 정리 후): 모집 취소, 입금 확인 = 취소+전액 환불, 미입금 = 취소. 다시 불러도 새로 바뀌는 것 없음", async () => {
    const { c, paid, unpaid, reported } = await setup();
    await exec(db, "update public.campaigns set closes_at = now() - interval '1 second', opens_at = now() - interval '2 hours' where id = $1", [c]);
    await verify(U.ADMIN, reported, 2, 18000);
    const r = await shortfall(U.ADMIN, c);
    expect(r).toMatchObject({ ok: true, detail: { cancelled: 3, refunds_requested: 2, verified_qty: 3, min_goal_qty: 5 } });
    expect((await one("select recruitment_status from public.campaigns where id = $1", [c])).recruitment_status).toBe("cancelled");
    expect(await orderRow(paid)).toMatchObject({ order_status: "cancelled", refund_status: "requested", released: true });
    expect(await orderRow(unpaid)).toMatchObject({ order_status: "cancelled", refund_status: "none", released: true });
    expect(await orderRow(reported)).toMatchObject({ order_status: "cancelled", refund_status: "requested" });
    expect((await one("select amount_krw from public.refunds where order_id = $1", [paid])).amount_krw).toBe(33000);

    const again = await shortfall(U.ADMIN, c);
    expect(again.detail).toMatchObject({ cancelled: 0, refunds_requested: 0 });
    expect(await count("select count(*) n from public.refunds where order_id = $1", [paid])).toBe(1);
  });

  it("목표를 달성했으면 CONFLICT(마감 뒤라도)", async () => {
    const c = await newCampaign({ minGoal: 2 });
    const a = await apply(U.A, c, 2);
    await verify(U.ADMIN, a.order!.id, 1, 33000);
    await exec(db, "update public.campaigns set recruitment_status = 'closed' where id = $1", [c]);
    expect((await shortfall(U.ADMIN, c)).code).toBe("CONFLICT");
    expect((await orderRow(a.order!.id)).order_status).toBe("active");
  });

  it("미달 처리 정책이 전액 환불이 아니면 POLICY_PENDING", async () => {
    const c = await newCampaign();
    await exec(db, "update public.participation_policy set shortfall_action = 'proceed'");
    try {
      expect((await shortfall(U.ADMIN, c)).code).toBe("POLICY_PENDING");
    } finally {
      await exec(db, "update public.participation_policy set shortfall_action = 'refund_all'");
    }
  });
});

describe("관리자 목록", () => {
  it("주문·받은 돈·회원 메모·환불을 담고, 메일 같은 연락처는 없다", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await report(U.A, a.order!, undefined, "보냈어요");
    const r = await svc("participation_admin_list_orders", [U.ADMIN, c]);
    const orders = (r.detail as { orders: Record<string, unknown>[] }).orders;
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ id: a.order!.id, display_name: "회원A", payment_status: "reported", received_krw: 0, member_note: "보냈어요", refund: null });
    expect(JSON.stringify(orders[0])).not.toMatch(/email|phone/i);
  });
});

describe("F04 R2", () => {
  it("가: 만료 주문에 늦은 돈 5000 + 3000 → 받은 돈 8000, 환불도 8000", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await exec(db, "update public.orders set expires_at = now() - interval '1 second' where id = $1", [a.order!.id]);
    await svc("participation_expire_due", []);
    expect((await verify(U.ADMIN, a.order!.id, 3, 5000)).order?.payment_status).toBe("mismatch");
    expect((await verify(U.ADMIN, a.order!.id, 4, 3000)).detail).toMatchObject({ received_total_krw: 8000 });
    await adminCancel(U.ADMIN, a.order!.id, 5);
    expect((await one("select amount_krw from public.refunds where order_id = $1", [a.order!.id])).amount_krw).toBe(8000);
    await refundStep(U.ADMIN, a.order!.id, 6, "start");
    expect((await refundStep(U.ADMIN, a.order!.id, 7, "complete", "지급-8000")).ok).toBe(true);
  });

  it("가: 진행 중 주문 10000 + 8000(합계 맞음) → verified, 취소하면 18000 환불", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await verify(U.ADMIN, a.order!.id, 1, 10000);
    await verify(U.ADMIN, a.order!.id, 2, 8000);
    await adminCancel(U.ADMIN, a.order!.id, 3);
    expect((await one("select amount_krw from public.refunds where order_id = $1", [a.order!.id])).amount_krw).toBe(18000);
  });

  it("가: 더 들어와 합계가 넘으면 mismatch, 환불은 합계 전부", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await verify(U.ADMIN, a.order!.id, 1, 10000);
    expect((await verify(U.ADMIN, a.order!.id, 2, 10000)).order?.payment_status).toBe("mismatch");
    await adminCancel(U.ADMIN, a.order!.id, 3);
    expect((await one("select amount_krw from public.refunds where order_id = $1", [a.order!.id])).amount_krw).toBe(20000);
  });

  it("가: 환불을 시작한 뒤에는 입금을 더 기록하지 않는다", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await verify(U.ADMIN, a.order!.id, 1, 18000);
    await adminCancel(U.ADMIN, a.order!.id, 2);
    expect((await verify(U.ADMIN, a.order!.id, 3, 1000)).code).toBe("INVALID_TRANSITION");
  });

  it("나: 만료 시각이 지났지만 아직 정리 안 된 주문도 확인하면 만료 + 늦은 돈(mismatch), 정리 뒤 확인과 같은 결과", async () => {
    const outcome = async (cleanFirst: boolean) => {
      const c = await newCampaign({ minGoal: 1 });
      const a = await apply(U.A, c, 1);
      await exec(db, "update public.orders set expires_at = now() - interval '1 second' where id = $1", [a.order!.id]);
      if (cleanFirst) await svc("participation_expire_due", []);
      const v = Number((await orderRow(a.order!.id)).version);
      const r = await verify(U.ADMIN, a.order!.id, v, 18000);
      const camp = await one("select goal_first_reached_at is not null reached from public.campaigns where id = $1", [c]);
      expect(r.ok).toBe(true);
      return { order_status: r.order?.order_status, payment_status: r.order?.payment_status, reached: camp.reached };
    };
    const before = await outcome(false);
    expect(before).toEqual({ order_status: "expired", payment_status: "mismatch", reached: false });
    expect(await outcome(true)).toEqual(before);
  });

  it("사: 확인 요청 뒤 입금 확인하면 요청 기록이 확인 기록으로 닫힌다(reported 0, 회원 메모 유지)", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await report(U.A, a.order!, undefined, "보냈어요");
    await verify(U.ADMIN, a.order!.id, 2, 18000);
    expect((await run(db, null, null, "select status, received_krw, member_note from public.payment_records where order_id = $1", [a.order!.id])).rows).toEqual([
      { status: "verified", received_krw: 18000, member_note: "보냈어요" },
    ]);
    const list = await svc("participation_admin_list_orders", [U.ADMIN, c]);
    expect((list.detail as { orders: Record<string, unknown>[] }).orders[0]).toMatchObject({ member_note: "보냈어요", received_krw: 18000 });
  });

  describe("라: 입금·환불 기록 보호 트리거(소유자 권한으로도)", () => {
    async function paidAndRefunded() {
      const c = await newCampaign();
      const a = await apply(U.A, c, 1);
      await verify(U.ADMIN, a.order!.id, 1, 18000);
      await adminCancel(U.ADMIN, a.order!.id, 2);
      return a.order!.id;
    }

    it("지우기 금지", async () => {
      const id = await paidAndRefunded();
      expect((await run(db, null, null, "delete from public.payment_records where order_id = $1", [id])).code).toBe("23514");
      expect((await run(db, null, null, "delete from public.refunds where order_id = $1", [id])).code).toBe("23514");
    });

    it("끝난 입금 기록(verified)과 환불 금액·주문은 바꿀 수 없다", async () => {
      const id = await paidAndRefunded();
      expect((await run(db, null, null, "update public.payment_records set received_krw = 1 where order_id = $1", [id])).code).toBe("23514");
      expect((await run(db, null, null, "update public.refunds set amount_krw = 1 where order_id = $1", [id])).code).toBe("23514");
      const other = await apply(U.B, await newCampaign(), 1);
      expect((await run(db, null, null, "update public.refunds set order_id = $2 where order_id = $1", [id, other.order!.id])).code).toBe("23514");
    });

    it("환불 상태는 requested → processing → completed만, 건너뛰기·되돌리기 금지", async () => {
      const id = await paidAndRefunded();
      expect((await run(db, null, null, "update public.refunds set status = 'completed', payout_ref = 'x', processed_by = $2, processed_at = now() where order_id = $1", [id, U.ADMIN])).code).toBe("23514");
      await refundStep(U.ADMIN, id, 3, "start");
      expect((await run(db, null, null, "update public.refunds set status = 'requested' where order_id = $1", [id])).code).toBe("23514");
      await refundStep(U.ADMIN, id, 4, "complete", "지급-1");
      expect((await run(db, null, null, "update public.refunds set payout_ref = '바꿈' where order_id = $1", [id])).code).toBe("23514");
    });

    it("보호 트리거 함수는 아무 역할도 직접 실행할 수 없다", async () => {
      for (const fn of ["public.payment_records_guard()", "public.refunds_guard()"]) {
        for (const role of ["anon", "authenticated", "service_role"]) {
          expect((await one("select has_function_privilege($1, $2, 'EXECUTE') v", [role, fn])).v, `${role} ${fn}`).toBe(false);
        }
      }
    });
  });
});
