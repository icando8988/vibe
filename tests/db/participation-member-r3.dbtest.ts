/**
 * BE-MEMBER-PARTICIPATION R3 (20261209210000_participation_member_r3.sql)
 * "권" 문장, 보낸 뒤 회원 취소 거절, 회원용 반려 문장, 회원 환불 계좌(암호문 봉투만·관리자만·완료 때 지움), 운영 준비물 왕복.
 * 봉투 값은 모두 가짜(실제 암호화는 서버 시험에서).
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PARTICIPATION_POLICY as P } from "@/lib/domain/participation-policy";
import { emptyDb, exec, freshDb, migrationFiles, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG_NAME = "20261209210000_participation_member_r3.sql";
const MIG = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "participation-member-r3", n), "utf8");

let db: Db;
const U = {
  ADMIN: "00000000-0000-4000-8000-00000000ad83",
  A: "00000000-0000-4000-8000-0000000003a1",
  B: "00000000-0000-4000-8000-0000000003b1",
} as const;
interface Res {
  ok: boolean;
  code: string | null;
  message: string;
  replay: boolean;
  detail: Record<string, unknown> | null;
  order: { id: string; version: number; order_status: string; refund_status: string } | null;
}
type Item = Record<string, unknown>;
let keySeq = 0;
const newKey = () => `r3-key-${String(++keySeq).padStart(13, "0")}`;
let bookId = "";
// 가짜 봉투(형식만 맞음)
const ENV = { kv: 1, av: 1, ct: "QUFBQUFBQUFBQUFBQUFBQUFBQUE=", nonce: "MTIzNDU2Nzg5MDEy", tag: "MTIzNDU2Nzg5MDEyMzQ1Ng==" };
const ENV2 = { ...ENV, ct: "QkJCQkJCQkJCQkJCQkJCQkJCQkI=" };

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
const one = async (sql: string, params: unknown[] = []) => (await run(db, null, null, sql, params)).rows[0] ?? {};
const ver = async (id: string) => Number((await one("select version from public.orders where id = $1", [id])).version);
async function newCampaign(limit = 5, max = 100): Promise<string> {
  const r = await db.query(
    `insert into public.campaigns (book_id, channel, unit_price_krw, shipping_fee_krw, max_qty, min_goal_qty, per_user_limit, opens_at, closes_at,
       payment_deadline_at, review_status, recruitment_status)
     values ($1, 'direct', 15000, 3000, $2, 1, $3, now() - interval '1 hour', now() + interval '10 days', now() + interval '9 days', 'approved', 'open')
     returning id`,
    [bookId, max, limit],
  );
  return String(r.rows[0]!.id);
}
const applyRes = (u: string, c: string, q = 1) => svc("participation_apply", [u, c, q, newKey(), P.version]);
const apply = async (u: string, c: string, q = 1) => (await applyRes(u, c, q)).order!.id;
const item = async (u: string, id: string) => ((await svc("participation_member_orders", [u, id])).detail!.items as Item[])[0]!;
const report = async (u: string, id: string) => expect((await svc("participation_report_payment", [u, id, await ver(id), null])).ok).toBe(true);
const verify = async (id: string) => expect((await svc("participation_admin_verify_payment", [U.ADMIN, id, await ver(id), 18000, "대사"])).ok).toBe(true);
/** 입금 확인 뒤 관리자 취소 → 환불 requested */
async function refunded(u: string = U.A): Promise<string> {
  const id = await apply(u, await newCampaign());
  await report(u, id);
  await verify(id);
  expect((await svc("participation_admin_cancel_order", [U.ADMIN, id, await ver(id), "관리자 취소"])).ok).toBe(true);
  return id;
}
const setAcc = async (u: string, id: string, e = ENV) => svc("participation_member_set_refund_account", [u, id, e.kv, e.av, e.ct, e.nonce, e.tag]);
const refundStep = async (id: string, step: string, payout: string | null = null, note: string | null = null) =>
  svc("participation_admin_refund_step", [U.ADMIN, id, await ver(id), step, payout, note]);
const accRow = async (id: string) => (await run(db, null, null, "select * from public.participation_refund_accounts where order_id = $1", [id])).rows[0];

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${U.ADMIN}', now()), ('${U.A}', now()), ('${U.B}', now());
     update public.profiles set approval_status = 'approved' where id = '${U.ADMIN}';
     update public.profiles set approval_status = 'active' where id in ('${U.A}', '${U.B}');
     insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin');`,
  );
  const p = await db.query(`insert into public.projects (slug, title, publication_status) values ('r3', 'R3', 'published') returning id`);
  const b = await db.query(
    `insert into public.books (project_id, slug, title, format, publication_status) values ($1, 'r3-print', '원더풀 책', 'print', 'published') returning id`,
    [p.rows[0]!.id],
  );
  bookId = String(b.rows[0]!.id);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("R3 신청 거절 문장 단위 권", () => {
  it("1인 최대·남은 수량", async () => {
    const c = await newCampaign(2, 3);
    expect(await applyRes(U.A, c, 3)).toMatchObject({ code: "INVALID_QUANTITY", message: "1인 최대 2권까지 신청할 수 있습니다." });
    await apply(U.B, c, 2);
    expect(await applyRes(U.A, c, 2)).toMatchObject({ code: "SOLD_OUT", message: "남은 수량은 1권입니다." });
  });
});

describe("R3 보낸 뒤 회원 취소 거절", () => {
  it("shipped·delivered는 INVALID_TRANSITION, can_cancel false, 주문 그대로. 보내기 전(ready)은 취소 요청 가능", async () => {
    for (const st of ["shipped", "delivered"]) {
      const id = await apply(U.A, await newCampaign());
      await report(U.A, id);
      await verify(id);
      await exec(db, `update public.orders set fulfillment_status = '${st}' where id = '${id}'`);
      const v = await ver(id);
      expect((await item(U.A, id)).can_cancel, st).toBe(false);
      expect(await svc("participation_cancel", [U.A, id, v, null])).toMatchObject({
        ok: false, code: "INVALID_TRANSITION", message: "책을 보낸 뒤에는 취소할 수 없습니다. 받으신 뒤 문의해 주세요.",
      });
      expect(await ver(id)).toBe(v);
      expect((await one("select order_status from public.orders where id = $1", [id])).order_status).toBe("active");
    }
    const r = await apply(U.A, await newCampaign());
    await report(U.A, r);
    await verify(r);
    await exec(db, `update public.orders set fulfillment_status = 'ready' where id = '${r}'`);
    expect((await item(U.A, r)).can_cancel).toBe(true);
    expect(await svc("participation_cancel", [U.A, r, await ver(r), null])).toMatchObject({ ok: true, order: { order_status: "cancellation_requested" } });
  });
});

describe("R3 회원용 입금 반려 문장", () => {
  it("회원 문장은 회원 목록에, 내부 사유는 감사에만. 문장 없이도 반려(기존 4개 인자 호출), 301자는 거절", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c);
    await report(U.A, a);
    expect(await svc("participation_admin_reject_report", [U.ADMIN, a, await ver(a), "내부: 통장 대조 0건", "x".repeat(301)])).toMatchObject({ code: "INVALID_INPUT" });
    expect((await svc("participation_admin_reject_report", [U.ADMIN, a, await ver(a), "내부: 통장 대조 0건", "  입금자 이름으로 들어온 돈이 없어요.  "])).ok).toBe(true);
    const x = await item(U.A, a);
    expect(x.last_report).toMatchObject({ status: "rejected", member_message: "입금자 이름으로 들어온 돈이 없어요." });
    expect(JSON.stringify(x)).not.toContain("통장 대조");
    const au = await one("select reason, detail from public.audit_events where action = 'payment.report_rejected' and target_id = $1", [a]);
    expect(au).toMatchObject({ reason: "내부: 통장 대조 0건", detail: { member_message_set: true } });

    // 다시 입금 알림 → 최근 기록은 reported, 문장 안 보임
    await report(U.A, a);
    expect((await item(U.A, a)).last_report).toMatchObject({ status: "reported", member_message: null });

    // 4개 인자(서버 옛 호출 모양)도 그대로
    const b = await apply(U.A, c);
    await report(U.A, b);
    const r4 = await db.query("select public.participation_admin_reject_report(p_actor_id => $1, p_order_id => $2, p_expected_version => $3, p_reason => $4) r", [U.ADMIN, b, await ver(b), "내부"]);
    expect((r4.rows[0]!.r as Res).ok).toBe(true);
    expect((await item(U.A, b)).last_report).toMatchObject({ status: "rejected", member_message: null });
  });
});

describe("R3 회원 환불 계좌", () => {
  it("환불 접수 전에는 못 적음, 남의 주문 FORBIDDEN, 형식 검사", async () => {
    const id = await apply(U.A, await newCampaign());
    expect(await setAcc(U.A, id)).toMatchObject({ code: "INVALID_TRANSITION" });
    const r = await refunded();
    expect(await setAcc(U.B, r)).toMatchObject({ code: "FORBIDDEN" });
    for (const bad of [{ ...ENV, av: 2 }, { ...ENV, kv: 0 }, { ...ENV, nonce: "short" }, { ...ENV, tag: "x".repeat(24) }, { ...ENV, ct: "not base64!!" }]) {
      expect(await setAcc(U.A, r, bad)).toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(await accRow(r)).toBeUndefined();
  });

  it("적기 → 목록엔 적음 여부만 → 관리자 보기(봉투, 볼 때마다 감사) → requested 동안 바꾸기 → processing 뒤 바꾸기 CONFLICT → 완료되면 지움", async () => {
    const r = await refunded();
    expect((await item(U.A, r)).refund_account).toEqual({ submitted: false, submitted_at: null, can_submit: true });
    expect(await svc("participation_admin_get_refund_account", [U.ADMIN, r])).toMatchObject({ ok: true, detail: { submitted: false, refund_status: "requested" } });

    expect(await setAcc(U.A, r)).toMatchObject({ ok: true, message: "환불 받을 계좌를 받았습니다." });
    const x = await item(U.A, r);
    expect(x.refund_account).toMatchObject({ submitted: true, can_submit: true });
    expect(JSON.stringify(x)).not.toContain(ENV.ct);

    expect(await svc("participation_admin_get_refund_account", [U.A, r])).toMatchObject({ code: "FORBIDDEN" });
    const g = await svc("participation_admin_get_refund_account", [U.ADMIN, r]);
    expect(g.detail).toMatchObject({ submitted: true, refund_status: "requested", envelope: { key_version: 1, aad_version: 1, ciphertext: ENV.ct, nonce: ENV.nonce, tag: ENV.tag } });
    const views = await run(db, null, null, "select detail from public.audit_events where action = 'participation.refund_account_view' and target_id = $1", [r]);
    expect(views.rows).toHaveLength(1);

    expect(await setAcc(U.A, r, ENV2)).toMatchObject({ ok: true, message: "환불 받을 계좌를 바꿨습니다." });
    expect((await accRow(r))!.ciphertext).toBe(ENV2.ct);
    const subs = await run(db, null, null, "select detail, reason from public.audit_events where action = 'participation.refund_account_submit' and target_id = $1 order by id", [r]);
    expect(subs.rows.map((s) => (s.detail as Item).first)).toEqual([true, false]);
    const all = JSON.stringify([subs.rows, views.rows, (await run(db, null, null, "select payload from public.notification_outbox where kind = 'admin.refund_account_submitted'")).rows]);
    expect(all).not.toContain(ENV.ct.slice(0, 12));
    expect(all).not.toContain(ENV2.ct.slice(0, 12));
    const alerts = await run(db, null, null, "select payload, recipient_user_id from public.notification_outbox where kind = 'admin.refund_account_submitted' and order_id = $1 order by seq", [r]);
    expect(alerts.rows.map((x) => (x.payload as Item).first)).toEqual([true, false]);

    expect((await refundStep(r, "start")).ok).toBe(true);
    expect((await item(U.A, r)).refund_account).toMatchObject({ submitted: true, can_submit: false });
    expect(await setAcc(U.A, r)).toMatchObject({ code: "CONFLICT" });
    expect((await refundStep(r, "complete", "PAYOUT-1")).ok).toBe(true);
    expect(await accRow(r)).toBeUndefined();
    expect((await item(U.A, r)).refund_account).toBeNull();
    expect(await svc("participation_admin_get_refund_account", [U.ADMIN, r])).toMatchObject({ detail: { submitted: false, refund_status: "completed" } });
  });

  it("processing인데 아직 안 적었으면 처음 적기는 됨, 환불 반려면 계좌는 남음(다시 접수 대비)", async () => {
    const r = await refunded();
    expect((await refundStep(r, "start")).ok).toBe(true);
    expect((await item(U.A, r)).refund_account).toMatchObject({ submitted: false, can_submit: true });
    expect((await setAcc(U.A, r)).ok).toBe(true);
    expect((await refundStep(r, "reject", null, "중복 접수")).ok).toBe(true);
    expect(await accRow(r)).toBeDefined();
  });

  it("표·함수 권한: 클라이언트·service_role 직접 표 접근 없음, 트리거 함수 실행 없음", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      const sel = await run(db, role as "anon", null, "select * from public.participation_refund_accounts");
      expect(sel.ok, role).toBe(false);
      expect(sel.code).toBe("42501");
    }
    for (const role of ["anon", "authenticated"]) {
      const f = await run(db, role as "anon", null, "select public.participation_member_set_refund_account(null, null, null, null, null, null, null)");
      expect(f.code, role).toBe("42501");
    }
    const t = await one(`select has_function_privilege('service_role', 'public.participation_refund_account_clear()', 'execute') x`);
    expect(t.x).toBe(false);
  });
});

// ---------------------------------------------------------------------
async function dbUpTo(through: boolean): Promise<Db> {
  const d = await emptyDb();
  await d.exec(readFileSync(join(ROOT, "tests", "db", "supabase-stub.sql"), "utf8"));
  for (const f of migrationFiles()) {
    const name = basename(f);
    if (name < MIG_NAME || (through && name === MIG_NAME)) await d.exec(readFileSync(f, "utf8"));
  }
  return d;
}
const SNAP = `
select 'fn' k, p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' v, md5(p.prosrc) x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
union all select 'fpriv', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || r.rolname, has_function_privilege(r.oid, p.oid, 'EXECUTE')::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r where n.nspname = 'public' and r.rolname in ('anon', 'authenticated', 'service_role')
union all select 'con', r.relname || '.' || co.conname, pg_get_constraintdef(co.oid) from pg_constraint co join pg_class r on r.oid = co.conrelid join pg_namespace n on n.oid = r.relnamespace where n.nspname = 'public' and co.contype <> 'n'
union all select 'rel', c.relname, c.relkind::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'i')
union all select 'col', table_name || '.' || column_name, data_type from information_schema.columns where table_schema = 'public' and table_name in ('payment_records', 'refunds', 'orders')
union all select 'trg', c.relname || '.' || t.tgname, md5(pg_get_triggerdef(t.oid)) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and not t.tgisinternal
order by 1, 2, 3`;
const snap = async (d: Db) => (await d.query(SNAP)).rows.map((r) => `${r.k} ${r.v} ${r.x}`).join("\n");
const pre = async (d: Db) => {
  const r = (await d.exec(ops("PRECHECK.sql"))) as { rows: Record<string, unknown>[] }[];
  return r[r.length - 1]!.rows[0]!;
};
const fails = async (d: Db, sql: string) => {
  try {
    await d.exec(sql);
    return null;
  } catch (e) {
    await d.exec("rollback").catch(() => undefined);
    return String((e as Error).message);
  }
};

describe("R3 migration 멈춤 조건과 운영 준비물 왕복", () => {
  it("PRECHECK before → APPLY → after(새로 만든 DB와 같음) → 다시 APPLY 멈춤 → ROLLBACK → 적용 전과 같음 → 다시 ROLLBACK 멈춤 → 다시 APPLY", async () => {
    const d = await dbUpTo(false);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false, new_objects: 0 });
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await pre(d)).toMatchObject({ state: "after", applied_ok: true, new_objects: 7, sr_exec: 3, client_exec: 0, table_open: false });
    const ref = await dbUpTo(true);
    expect(await snap(d)).toBe(await snap(ref));
    await ref.close();
    const s1 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("R3 멈춤");
    expect(await snap(d)).toBe(s1);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await snap(d)).toBe(s0);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("R3 ROLLBACK 멈춤");
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect((await pre(d)).applied_ok).toBe(true);
    await d.close();
  });

  it("운영 함수가 CRLF 판이어도 통과(줄끝 맞춰 비교)", async () => {
    const d = await dbUpTo(false);
    const def = (await d.query("select pg_get_functiondef('public.participation_cancel(uuid, uuid, integer, text)'::regprocedure) s")).rows[0]!.s as string;
    await d.exec(def.replace(/\n/g, "\r\n"));
    expect(((await d.query("select position(chr(13) in prosrc) > 0 x from pg_proc where oid = 'public.participation_cancel(uuid, uuid, integer, text)'::regprocedure")).rows[0]!.x)).toBe(true);
    expect((await pre(d)).ok_to_apply).toBe(true);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    await d.close();
  });

  it("바꿀 함수가 다른 판이면 멈추고 아무것도 안 바뀜", async () => {
    const d = await dbUpTo(false);
    const def = (await d.query("select pg_get_functiondef('public.participation_cancel(uuid, uuid, integer, text)'::regprocedure) s")).rows[0]!.s as string;
    await d.exec(def.replace("진행 중인 주문만 취소할 수 있습니다.", "다른 판"));
    const s0 = await snap(d);
    expect(await fails(d, `begin; ${MIG} commit;`)).toContain("예상한 판이 아닙니다");
    expect(await snap(d)).toBe(s0);
    expect((await pre(d)).state).toBe("partial");
    await d.close();
  });

  it("R2가 없으면 멈춤, 알림 종류가 다르면 멈춤", async () => {
    const d = await dbUpTo(false);
    await d.exec("drop table public.participation_live_switch cascade");
    expect(await fails(d, `begin; ${MIG} commit;`)).toContain("회원 준비(R2");
    await d.close();
    const e = await dbUpTo(false);
    await e.exec(`alter table public.notification_outbox drop constraint notification_outbox_kind_check;
      alter table public.notification_outbox add constraint notification_outbox_kind_check check (kind in ('member.order_applied'))`);
    const s0 = await snap(e);
    expect(await fails(e, `begin; ${MIG} commit;`)).toContain("알림 종류 목록이 예상");
    expect(await snap(e)).toBe(s0);
    await e.close();
  });

  it("새 종류 알림이 쌓인 뒤 ROLLBACK: 알림 종류 목록만 넓힌 채로", async () => {
    const d = await dbUpTo(false);
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    await d.exec(`select public.notification_enqueue('k1', 'admin.refund_account_submitted', null, null, null, '{}'::jsonb)`);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    const before = s0.split("\n");
    const diff = (await snap(d)).split("\n").filter((l) => !before.includes(l));
    expect(diff).toHaveLength(1);
    expect(diff[0]).toContain("admin.refund_account_submitted");
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, kinds_old: false });
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect((await pre(d)).applied_ok).toBe(true);
    await d.close();
  });

  it("R3 알림만 쌓인 뒤 R3 → R2 차례로 ROLLBACK: R2 ROLLBACK도 멈추지 않고 알림 종류 목록은 넓힌 채로", async () => {
    const d = await dbUpTo(false);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    const r2pre = readFileSync(join(ROOT, "supabase", "operations", "participation-member-ready", "PRECHECK.sql"), "utf8");
    const r2state = (await d.exec(r2pre)) as { rows: Record<string, unknown>[] }[];
    expect(r2state[r2state.length - 1]!.rows[0]!.state).toBe("partial"); // README: R3 뒤 점검은 R3 PRECHECK로
    await d.exec(`select public.notification_enqueue('k2', 'admin.refund_account_submitted', null, null, null, '{}'::jsonb)`);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    const r2 = readFileSync(join(ROOT, "supabase", "operations", "participation-member-ready", "ROLLBACK.sql"), "utf8");
    expect(await fails(d, r2)).toBeNull();
    expect((await d.query("select to_regclass('public.participation_live_switch') is null gone")).rows[0]!.gone).toBe(true);
    const def = (await d.query("select pg_get_constraintdef(oid) d from pg_constraint where conname = 'notification_outbox_kind_check'")).rows[0]!.d as string;
    expect(def).toContain("admin.refund_account_submitted");
    expect((await d.query("select count(*)::int n from public.notification_outbox where kind = 'admin.refund_account_submitted'")).rows[0]!.n).toBe(1);
    await d.close();
  });
});
