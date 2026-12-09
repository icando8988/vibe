/**
 * F05 운영 알림 대기열(20261209160000_participation_notification_outbox.sql).
 * 실제 발송 없음: 대기열에 쌓이는 것과 보호·권한·관리자 함수만 확인한다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NOTIFICATION_KINDS } from "@/lib/domain/notification-kinds";
import { PARTICIPATION_POLICY as P } from "@/lib/domain/participation-policy";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;
const U = {
  ADMIN: "00000000-0000-4000-8000-00000000ad01",
  A: "00000000-0000-4000-8000-0000000000a1",
  B: "00000000-0000-4000-8000-0000000000b2",
} as const;
interface Res {
  ok: boolean;
  code: string | null;
  message: string;
  replay: boolean;
  detail: Record<string, unknown> | null;
  order: { id: string; version: number } | null;
}
let keySeq = 0;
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
const apply = (u: string, c: string, q = 1) => svc("participation_apply", [u, c, q, `f05-key-${String(++keySeq).padStart(12, "0")}`, P.version]);
async function rows(sql: string, params: unknown[] = []) {
  return (await run(db, null, null, sql, params)).rows;
}
const kindsFor = async (orderId: string) =>
  (await rows("select kind from public.notification_outbox where order_id = $1 order by seq", [orderId])).map((r) => r.kind);
const version = async (id: string) => Number((await rows("select version from public.orders where id = $1", [id]))[0]!.version);

async function newCampaign(minGoal = 10): Promise<string> {
  const r = await db.query(
    `insert into public.campaigns (book_id, channel, unit_price_krw, shipping_fee_krw, max_qty, min_goal_qty, opens_at, closes_at, review_status, recruitment_status)
     values ($1, 'direct', 15000, 3000, 100, $2, now() - interval '1 hour', now() + interval '10 days', 'approved', 'open') returning id`,
    [bookId, minGoal],
  );
  return String(r.rows[0]!.id);
}

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email, email_confirmed_at) values ('${U.ADMIN}', 'admin@example.test', now()), ('${U.A}', 'a@example.test', now()), ('${U.B}', 'b@example.test', now());
     update public.profiles set approval_status = 'approved' where id = '${U.ADMIN}';
     update public.profiles set approval_status = 'active', display_name = '회원A' where id = '${U.A}';
     update public.profiles set approval_status = 'active' where id = '${U.B}';
     insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin');`,
  );
  const p = await db.query(`insert into public.projects (slug, title, publication_status) values ('f05', 'F05', 'published') returning id`);
  const b = await db.query(
    `insert into public.books (project_id, slug, title, format, publication_status) values ($1, 'f05-print', '책', 'print', 'published') returning id`,
    [p.rows[0]!.id],
  );
  bookId = String(b.rows[0]!.id);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("권한과 표", () => {
  it("클라이언트 역할은 아무 권한 없음, service_role은 읽기만, RLS 켜짐", async () => {
    for (const role of ["anon", "authenticated"]) {
      for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
        expect((await rows("select has_table_privilege($1, 'public.notification_outbox', $2) v", [role, p]))[0]!.v, `${role} ${p}`).toBe(false);
      }
    }
    for (const p of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
      expect((await rows("select has_table_privilege('service_role', 'public.notification_outbox', $1) v", [p]))[0]!.v, p).toBe(false);
    }
    expect((await rows("select has_table_privilege('service_role', 'public.notification_outbox', 'SELECT') v"))[0]!.v).toBe(true);
    expect((await rows("select relrowsecurity v from pg_class where oid = 'public.notification_outbox'::regclass"))[0]!.v).toBe(true);
    expect((await run(db, "service_role", null, "update public.notification_outbox set status = 'sent', sent_at = now()")).code).toBe("42501");
  });

  it("관리자 함수 2개는 service_role만, 트리거·도움 함수 4개는 아무도 실행 못 함", async () => {
    for (const fn of ["public.notification_outbox_admin_list(uuid, text, integer)", "public.notification_outbox_admin_cancel(uuid, uuid, text)"]) {
      for (const role of ["anon", "authenticated"]) {
        expect((await rows("select has_function_privilege($1, $2, 'EXECUTE') v", [role, fn]))[0]!.v, `${role} ${fn}`).toBe(false);
      }
      expect((await rows("select has_function_privilege('service_role', $1, 'EXECUTE') v", [fn]))[0]!.v, fn).toBe(true);
    }
    for (const fn of [
      "public.notification_outbox_guard()",
      "public.notification_enqueue(text, text, uuid, uuid, uuid, jsonb)",
      "public.orders_notify()",
      "public.campaigns_notify()",
    ]) {
      for (const role of ["anon", "authenticated", "service_role"]) {
        expect((await rows("select has_function_privilege($1, $2, 'EXECUTE') v", [role, fn]))[0]!.v, `${role} ${fn}`).toBe(false);
      }
    }
  });

  it("DB 종류 목록이 TS NOTIFICATION_KINDS와 같다", async () => {
    const def = String(
      (await rows("select pg_get_constraintdef(oid) d from pg_constraint where conrelid = 'public.notification_outbox'::regclass and conname = 'notification_outbox_kind_check'"))[0]!.d,
    );
    const dbKinds = [...def.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    expect(dbKinds).toEqual(Object.keys(NOTIFICATION_KINDS).sort());
  });
});

describe("주문 흐름에서 쌓이는 알림", () => {
  it("신청 → 확인 요청 → 입금 확인: 회원 신청 접수, 관리자 확인 요청, 회원 입금 확인", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await svc("participation_report_payment", [U.A, a.order!.id, 1, null]);
    await svc("participation_admin_verify_payment", [U.ADMIN, a.order!.id, 2, 18000, null]);
    expect(await kindsFor(a.order!.id)).toEqual(["member.order_applied", "admin.payment_reported", "member.payment_verified"]);
    const r = await rows(
      "select audience, recipient_user_id, payload from public.notification_outbox where order_id = $1 and kind = 'member.payment_verified'",
      [a.order!.id],
    );
    expect(r[0]).toMatchObject({ audience: "member", recipient_user_id: U.A, payload: { total_krw: 18000, received_total_krw: 18000 } });
    const admin = await rows("select audience, recipient_user_id from public.notification_outbox where order_id = $1 and kind = 'admin.payment_reported'", [a.order!.id]);
    expect(admin[0]).toEqual({ audience: "admins", recipient_user_id: null });
  });

  it("입금 내역 없음 → 회원 알림, 금액 다름 → 회원·관리자 알림", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await svc("participation_report_payment", [U.A, a.order!.id, 1, null]);
    await svc("participation_admin_reject_report", [U.ADMIN, a.order!.id, 2, "내역 없음"]);
    await svc("participation_admin_verify_payment", [U.ADMIN, a.order!.id, 3, 10000, null]);
    expect(await kindsFor(a.order!.id)).toEqual([
      "member.order_applied", "admin.payment_reported", "member.payment_report_rejected", "member.payment_mismatch", "admin.payment_mismatch",
    ]);
  });

  it("회원 취소 요청 → 관리자 알림, 관리자 취소·환불 → 회원 취소·환불 접수·완료", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await svc("participation_admin_verify_payment", [U.ADMIN, a.order!.id, 1, 18000, null]);
    await svc("participation_cancel", [U.A, a.order!.id, 2, null]);
    await svc("participation_admin_cancel_order", [U.ADMIN, a.order!.id, 3, "요청 승인"]);
    await svc("participation_admin_refund_step", [U.ADMIN, a.order!.id, 4, "start", null, null]);
    await svc("participation_admin_refund_step", [U.ADMIN, a.order!.id, 5, "complete", "지급-1", null]);
    expect(await kindsFor(a.order!.id)).toEqual([
      "member.order_applied", "member.payment_verified", "admin.cancellation_requested", "member.order_cancelled", "member.refund_requested",
      "member.refund_completed",
    ]);
    const done = await rows("select payload from public.notification_outbox where order_id = $1 and kind = 'member.refund_completed'", [a.order!.id]);
    expect(done[0]!.payload).toMatchObject({ refund_amount_krw: 18000, refund_status: "completed" });
  });

  it("입금 기한이 지나 풀리면 회원 알림", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await exec(db, "update public.orders set expires_at = now() - interval '1 second' where id = $1", [a.order!.id]);
    await svc("participation_expire_due", []);
    expect(await kindsFor(a.order!.id)).toEqual(["member.order_applied", "member.order_expired"]);
  });

  it("목표 첫 달성: 관리자 1줄 + 진행 중 신청 회원마다 1줄, 다시 달성해도 더 쌓이지 않음", async () => {
    const c = await newCampaign(2);
    const a = await apply(U.A, c, 1);
    const b = await apply(U.B, c, 1);
    await svc("participation_admin_verify_payment", [U.ADMIN, a.order!.id, 1, 18000, null]);
    await svc("participation_admin_verify_payment", [U.ADMIN, b.order!.id, 1, 18000, null]);
    const goal = await rows(
      "select kind, recipient_user_id from public.notification_outbox where campaign_id = $1 and kind like '%goal_reached' order by kind, recipient_user_id",
      [c],
    );
    expect(goal).toEqual([
      { kind: "admin.goal_reached", recipient_user_id: null },
      { kind: "member.goal_reached", recipient_user_id: U.A },
      { kind: "member.goal_reached", recipient_user_id: U.B },
    ]);
    const third = await apply(U.A, c, 1);
    await svc("participation_admin_verify_payment", [U.ADMIN, third.order!.id, 1, 18000, null]);
    expect((await rows("select count(*)::int n from public.notification_outbox where campaign_id = $1 and kind like '%goal_reached'", [c]))[0]!.n).toBe(3);
  });

  it("목표 미달 처리: 관리자 모집 취소 1줄 + 주문마다 취소(+환불 접수)", async () => {
    const c = await newCampaign(5);
    const a = await apply(U.A, c, 1);
    await svc("participation_admin_verify_payment", [U.ADMIN, a.order!.id, 1, 18000, null]);
    await exec(db, "update public.campaigns set recruitment_status = 'closed' where id = $1", [c]);
    expect((await svc("participation_admin_close_shortfall", [U.ADMIN, c, "목표 미달"])).ok).toBe(true);
    expect((await rows("select count(*)::int n from public.notification_outbox where campaign_id = $1 and kind = 'admin.campaign_cancelled'", [c]))[0]!.n).toBe(1);
    expect(await kindsFor(a.order!.id)).toEqual(["member.order_applied", "member.payment_verified", "member.order_cancelled", "member.refund_requested"]);
  });

  it("연락처 원문은 담지 않는다(메일 주소가 대기열 어디에도 없음)", async () => {
    const all = JSON.stringify(await rows("select * from public.notification_outbox"));
    expect(all.length).toBeGreaterThan(100);
    expect(all).not.toMatch(/@example\.test|email|phone/i);
  });

  it("같은 사건은 한 번만(event_key 고유, 같은 키로 다시 넣으면 건너뜀)", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await db.exec("begin");
    try {
      await db.query("select public.notification_enqueue($1, 'member.order_applied', $2, $3, $4, '{}'::jsonb)", [
        `member.order_applied:${a.order!.id}`, U.A, a.order!.id, c,
      ]);
      await db.exec("commit");
    } catch (e) {
      await db.exec("rollback");
      throw e;
    }
    expect(await kindsFor(a.order!.id)).toEqual(["member.order_applied"]);
    expect((await run(db, null, null, "select count(*) - count(distinct event_key) d from public.notification_outbox")).rows[0]!.d).toBe(0);
  });
});

describe("대기열 보호(소유자 권한으로도)", () => {
  async function oneItem() {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    return String((await rows("select id from public.notification_outbox where order_id = $1", [a.order!.id]))[0]!.id);
  }

  it("지우기·내용 바꾸기 금지", async () => {
    const id = await oneItem();
    expect((await run(db, null, null, "delete from public.notification_outbox where id = $1", [id])).code).toBe("23514");
    expect((await run(db, null, null, "update public.notification_outbox set payload = '{}'::jsonb where id = $1", [id])).code).toBe("23514");
    expect((await run(db, null, null, "update public.notification_outbox set recipient_user_id = $2 where id = $1", [id, U.B])).code).toBe("23514");
  });

  it("상태: pending → failed → pending 가능, sent·cancelled 뒤로는 못 바꿈, failed → sent 건너뛰기 금지", async () => {
    const id = await oneItem();
    expect((await run(db, null, null, "update public.notification_outbox set status = 'failed', attempts = 1 where id = $1", [id])).code).toBeUndefined();
    await exec(db, "update public.notification_outbox set status = 'failed', attempts = 1, last_error = '시험' where id = $1", [id]);
    expect((await run(db, null, null, "update public.notification_outbox set status = 'sent', sent_at = now() where id = $1", [id])).code).toBe("23514");
    await exec(db, "update public.notification_outbox set status = 'pending' where id = $1", [id]);
    await exec(db, "update public.notification_outbox set status = 'sent', sent_at = now() where id = $1", [id]);
    expect((await run(db, null, null, "update public.notification_outbox set status = 'pending' where id = $1", [id])).code).toBe("23514");
    expect((await run(db, null, null, "update public.notification_outbox set attempts = 9 where id = $1", [id])).code).toBe("23514");
  });

  it("받는 사람 짝 맞춤: 회원 알림은 회원 번호 필수, 관리자 알림은 비움", async () => {
    const ins = (kind: string, aud: string, rcp: string | null) =>
      run(db, null, null, "insert into public.notification_outbox (event_key, kind, audience, recipient_user_id) values ($1, $2, $3, $4)", [
        `t:${kind}:${aud}:${rcp}`, kind, aud, rcp,
      ]);
    expect((await ins("member.order_applied", "member", null)).code).toBe("23514");
    expect((await ins("admin.goal_reached", "admins", U.A)).code).toBe("23514");
    expect((await ins("admin.goal_reached", "member", U.A)).code).toBe("23514");
    expect((await ins("member.order_applied", "member", U.A)).code).toBeUndefined();
  });
});

describe("관리자 함수", () => {
  it("목록: 상태별 개수·받는 사람 표시 이름·발송 꺼짐 표시, 승인 안 된 사람은 FORBIDDEN, 잘못된 입력 INVALID_INPUT", async () => {
    const c = await newCampaign();
    await apply(U.A, c, 1);
    const r = await svc("notification_outbox_admin_list", [U.ADMIN, "pending", 500]);
    expect(r.ok).toBe(true);
    const d = r.detail as { items: Record<string, unknown>[]; counts: Record<string, number>; sending_enabled: boolean };
    expect(d.sending_enabled).toBe(false);
    expect(d.counts.pending).toBeGreaterThan(0);
    expect(d.items.some((i) => i.recipient_name === "회원A" && i.kind === "member.order_applied")).toBe(true);
    expect(JSON.stringify(d.items)).not.toMatch(/@example\.test/);
    expect((await svc("notification_outbox_admin_list", [U.A, null, 10])).code).toBe("FORBIDDEN");
    expect((await svc("notification_outbox_admin_list", [U.ADMIN, "nope", 10])).code).toBe("INVALID_INPUT");
    expect((await svc("notification_outbox_admin_list", [U.ADMIN, null, 501])).code).toBe("INVALID_INPUT");
  });

  it("취소: 사유 필수, 보낼 차례 → cancelled(감사 기록), 다시 하면 replay, 보낸 알림은 INVALID_TRANSITION", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    const id = String((await rows("select id from public.notification_outbox where order_id = $1", [a.order!.id]))[0]!.id);
    expect((await svc("notification_outbox_admin_cancel", [U.ADMIN, id, "  "])).code).toBe("INVALID_INPUT");
    expect((await svc("notification_outbox_admin_cancel", [U.A, id, "x"])).code).toBe("FORBIDDEN");
    const r = await svc("notification_outbox_admin_cancel", [U.ADMIN, id, "중복 안내"]);
    expect(r).toMatchObject({ ok: true, replay: false, detail: { status: "cancelled" } });
    expect((await rows("select cancelled_by, cancel_reason from public.notification_outbox where id = $1", [id]))[0]).toEqual({
      cancelled_by: U.ADMIN, cancel_reason: "중복 안내",
    });
    expect((await rows("select count(*)::int n from public.audit_events where action = 'notification.cancel' and target_id = $1", [id]))[0]!.n).toBe(1);
    expect((await svc("notification_outbox_admin_cancel", [U.ADMIN, id, "또"])).replay).toBe(true);

    const b = await apply(U.B, c, 1);
    const sentId = String((await rows("select id from public.notification_outbox where order_id = $1", [b.order!.id]))[0]!.id);
    await exec(db, "update public.notification_outbox set status = 'sent', sent_at = now() where id = $1", [sentId]);
    expect((await svc("notification_outbox_admin_cancel", [U.ADMIN, sentId, "늦음"])).code).toBe("INVALID_TRANSITION");
    expect((await svc("notification_outbox_admin_cancel", [U.ADMIN, "00000000-0000-4000-8000-00000000dead", "x"])).code).toBe("INVALID_INPUT");
    expect(await version(b.order!.id)).toBe(1);
  });
});

describe("표 전체 비우기(truncate) 막기 — F04 R2 재검수 덧붙임", () => {
  it("주문·입금·환불·알림 표는 소유자 권한으로도 truncate 불가(42501), cascade도 막힘", async () => {
    for (const t of ["orders", "payment_records", "refunds", "notification_outbox"]) {
      const r = await run(db, null, null, `truncate public.${t} cascade`);
      expect(r.code, t).toBe("42501");
    }
    expect(Number((await rows("select count(*) n from public.orders"))[0]!.n)).toBeGreaterThan(0);
  });

  it("막기 함수는 아무 역할도 직접 실행할 수 없다", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect((await rows("select has_function_privilege($1, 'public.participation_no_truncate()', 'EXECUTE') v", [role]))[0]!.v, role).toBe(false);
    }
  });
});

describe("F05 R2: 알림 쓰기 실패가 돈 처리를 막지 않음", () => {
  /** 대기열 쓰기를 일부러 실패시키는 임시 제약(그 종류만 막음). 끝나면 지운다. */
  async function withBrokenKind<T>(kind: string, fn: () => Promise<T>): Promise<T> {
    await exec(db, `alter table public.notification_outbox add constraint t_break check (kind <> '${kind}') not valid`);
    try {
      return await fn();
    } finally {
      await exec(db, "alter table public.notification_outbox drop constraint t_break");
    }
  }
  const failures = (orderId: string) =>
    rows("select event_key, kind, error_code, constraint_name from public.notification_failures where order_id = $1 order by seq", [orderId]);

  it("입금 확인: 대기열 쓰기가 실패해도 입금 확인 성공, 주문 verified, 실패 기록 1줄, 다시 불러도 안 늘어남", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    const r = await withBrokenKind("member.payment_verified", () => svc("participation_admin_verify_payment", [U.ADMIN, a.order!.id, 1, 18000, null]));
    expect(r.ok).toBe(true);
    expect((await rows("select payment_status from public.orders where id = $1", [a.order!.id]))[0]!.payment_status).toBe("verified");
    expect(await kindsFor(a.order!.id)).toEqual(["member.order_applied"]);
    expect(await failures(a.order!.id)).toEqual([
      { event_key: `member.payment_verified:${a.order!.id}:v2`, kind: "member.payment_verified", error_code: "23514", constraint_name: "t_break" },
    ]);
    // 다시 불러도(이미 확인됨 → INVALID_TRANSITION, 같은 사건 키를 다시 넣어도) 실패 기록은 1줄
    expect((await svc("participation_admin_verify_payment", [U.ADMIN, a.order!.id, 2, 18000, null])).code).toBe("INVALID_TRANSITION");
    await withBrokenKind("member.payment_verified", async () => {
      await db.exec("begin");
      try {
        await db.query("select public.notification_enqueue($1, 'member.payment_verified', $2, $3, $4, '{}'::jsonb)", [
          `member.payment_verified:${a.order!.id}:v2`, U.A, a.order!.id, c,
        ]);
        await db.exec("commit");
      } catch (e) {
        await db.exec("rollback");
        throw e;
      }
    });
    expect(await failures(a.order!.id)).toHaveLength(1);
  });

  it("환불·취소·만료·미달 처리도 알림 실패와 상관없이 끝까지 간다", async () => {
    const c = await newCampaign(5);
    const paid = await apply(U.A, c, 1);
    await svc("participation_admin_verify_payment", [U.ADMIN, paid.order!.id, 1, 18000, null]);
    const late = await apply(U.B, c, 1);
    await exec(db, "update public.orders set expires_at = now() - interval '1 second' where id = $1", [late.order!.id]);
    await exec(db, "update public.campaigns set recruitment_status = 'closed' where id = $1", [c]);
    await exec(db, "alter table public.notification_outbox add constraint t_break_all check (false) not valid");
    try {
      expect((await svc("participation_expire_due", [])).ok ?? true).toBeTruthy();
      expect((await svc("participation_admin_close_shortfall", [U.ADMIN, c, "목표 미달"])).ok).toBe(true);
      const v = await version(paid.order!.id);
      await svc("participation_admin_refund_step", [U.ADMIN, paid.order!.id, v, "start", null, null]);
      expect((await svc("participation_admin_refund_step", [U.ADMIN, paid.order!.id, v + 1, "complete", "지급-1", null])).ok).toBe(true);
    } finally {
      await exec(db, "alter table public.notification_outbox drop constraint t_break_all");
    }
    expect((await rows("select order_status, refund_status from public.orders where id = $1", [paid.order!.id]))[0]).toEqual({
      order_status: "cancelled", refund_status: "completed",
    });
    expect((await rows("select order_status from public.orders where id = $1", [late.order!.id]))[0]!.order_status).toBe("expired");
    expect((await rows("select recruitment_status from public.campaigns where id = $1", [c]))[0]!.recruitment_status).toBe("cancelled");
    const kinds = (await rows("select kind from public.notification_failures where order_id = $1 or campaign_id = $2", [paid.order!.id, c])).map((r) => r.kind);
    expect(kinds).toEqual(expect.arrayContaining(["member.order_cancelled", "member.refund_requested", "member.refund_completed", "admin.campaign_cancelled"]));
  });

  it("트리거 본문 자체가 실패해도 주문 처리는 성공하고 트리거 실패가 1줄 기록된다", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    const original = String((await rows("select pg_get_functiondef('public.notification_enqueue(text, text, uuid, uuid, uuid, jsonb)'::regprocedure) d"))[0]!.d);
    // 쌓기 함수를 잠시 "무조건 오류"로 바꿔(자체 오류 처리 없음) 트리거 본문의 바깥 오류 처리를 확인한다.
    await exec(db, `create or replace function public.notification_enqueue(p_event_key text, p_kind text, p_recipient uuid, p_order_id uuid,
        p_campaign_id uuid, p_payload jsonb) returns void language plpgsql security definer set search_path = ''
        as $f$ begin raise exception 'boom'; end; $f$`);
    let r: Res;
    try {
      r = await svc("participation_admin_verify_payment", [U.ADMIN, a.order!.id, 1, 18000, null]);
    } finally {
      await exec(db, original);
    }
    expect(r.ok).toBe(true);
    expect((await rows("select payment_status from public.orders where id = $1", [a.order!.id]))[0]!.payment_status).toBe("verified");
    expect(await failures(a.order!.id)).toEqual([
      { event_key: `trigger.orders_notify:${a.order!.id}:v2`, kind: null, error_code: "P0001", constraint_name: null },
    ]);
    // 되돌린 뒤에는 정상으로 쌓인다
    await svc("participation_cancel", [U.A, a.order!.id, 2, null]);
    expect(await kindsFor(a.order!.id)).toEqual(["member.order_applied", "admin.cancellation_requested"]);
  });

  it("실패 기록 표: 연락처 없음, 지우기·바꾸기·truncate 금지, 클라이언트 권한 없음, 관리자 목록에 보임", async () => {
    const all = JSON.stringify(await rows("select * from public.notification_failures"));
    expect(all).not.toMatch(/@example\.test|email|phone/i);
    expect((await run(db, null, null, "delete from public.notification_failures")).code).toBe("23514");
    expect((await run(db, null, null, "update public.notification_failures set error_code = 'x'")).code).toBe("23514");
    expect((await run(db, null, null, "truncate public.notification_failures")).code).toBe("42501");
    for (const role of ["anon", "authenticated"]) {
      expect((await rows("select has_table_privilege($1, 'public.notification_failures', 'SELECT') v", [role]))[0]!.v, role).toBe(false);
    }
    for (const p of ["INSERT", "UPDATE", "DELETE"]) {
      expect((await rows("select has_table_privilege('service_role', 'public.notification_failures', $1) v", [p]))[0]!.v, p).toBe(false);
    }
    for (const fn of ["public.notification_failures_guard()", "public.notification_record_failure(text, text, uuid, uuid, text, text)"]) {
      for (const role of ["anon", "authenticated", "service_role"]) {
        expect((await rows("select has_function_privilege($1, $2, 'EXECUTE') v", [role, fn]))[0]!.v, `${role} ${fn}`).toBe(false);
      }
    }
    const list = await svc("notification_outbox_admin_list", [U.ADMIN, null, 10]);
    const d = list.detail as { failures_total: number; failures: Record<string, unknown>[] };
    expect(d.failures_total).toBeGreaterThan(0);
    expect(d.failures[0]).toHaveProperty("error_code");
  });
});
