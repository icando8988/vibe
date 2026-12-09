/**
 * BE-MEMBER-PARTICIPATION (20261209200000_participation_member_ready.sql)
 * 회원 본인 신청 목록·한 건: 자기 것만, 상태 깃발이 회원 취소·입금 알림 함수의 허용 조건과 같음, 내부 열 없음, 권한, 운영 준비물 왕복.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PARTICIPATION_POLICY as P } from "@/lib/domain/participation-policy";
import { emptyDb, exec, freshDb, migrationFiles, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG_NAME = "20261209200000_participation_member_ready.sql";
const MIG = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "participation-member-ready", n), "utf8");

let db: Db;
const U = {
  ADMIN: "00000000-0000-4000-8000-00000000ad81",
  A: "00000000-0000-4000-8000-0000000008a1",
  B: "00000000-0000-4000-8000-0000000008b1",
} as const;
interface Res {
  ok: boolean;
  code: string | null;
  message: string;
  replay: boolean;
  detail: Record<string, unknown> | null;
  order: { id: string; version: number } | null;
}
type Item = Record<string, unknown>;
let keySeq = 0;
const newKey = () => `mo-key-${String(++keySeq).padStart(13, "0")}`;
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
const one = async (sql: string, params: unknown[] = []) => (await run(db, null, null, sql, params)).rows[0] ?? {};
const ver = async (id: string) => Number((await one("select version from public.orders where id = $1", [id])).version);
async function newCampaign(): Promise<string> {
  const r = await db.query(
    `insert into public.campaigns (book_id, channel, unit_price_krw, shipping_fee_krw, max_qty, min_goal_qty, opens_at, closes_at,
       payment_deadline_at, review_status, recruitment_status)
     values ($1, 'direct', 15000, 3000, 100, 10, now() - interval '1 hour', now() + interval '10 days', now() + interval '9 days', 'approved', 'open')
     returning id`,
    [bookId],
  );
  return String(r.rows[0]!.id);
}
const apply = async (u: string, c: string, q = 1) => (await svc("participation_apply", [u, c, q, newKey(), P.version])).order!.id;
const mine = async (u: string, id: string | null = null) => svc("participation_member_orders", [u, id]);
const items = async (u: string) => (await mine(u)).detail!.items as Item[];
const item = async (u: string, id: string) => ((await mine(u, id)).detail!.items as Item[])[0]!;

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${U.ADMIN}', now()), ('${U.A}', now()), ('${U.B}', now());
     update public.profiles set approval_status = 'approved' where id = '${U.ADMIN}';
     update public.profiles set approval_status = 'active' where id in ('${U.A}', '${U.B}');
     insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin');`,
  );
  const p = await db.query(`insert into public.projects (slug, title, publication_status) values ('mo', 'MO', 'published') returning id`);
  const b = await db.query(
    `insert into public.books (project_id, slug, title, format, publication_status) values ($1, 'mo-print', '원더풀 책', 'print', 'published') returning id`,
    [p.rows[0]!.id],
  );
  bookId = String(b.rows[0]!.id);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("회원 본인 신청 목록", () => {
  it("자기 주문만, 최근 순, 남의 주문 한 건은 FORBIDDEN(있는지 알리지 않음), 없는 회원은 빈 목록", async () => {
    const c = await newCampaign();
    const a1 = await apply(U.A, c);
    const a2 = await apply(U.A, c, 2);
    const b1 = await apply(U.B, c);
    const list = await items(U.A);
    expect(list.map((x) => x.id).slice(0, 2)).toEqual([a2, a1]);
    expect(list.some((x) => x.id === b1)).toBe(false);
    expect((await mine(U.A)).detail).toMatchObject({ count: list.length });
    expect(await mine(U.A, b1)).toMatchObject({ ok: false, code: "FORBIDDEN", message: "주문을 찾을 수 없습니다." });
    expect(await mine(U.A, "00000000-0000-4000-8000-00000000dead")).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(await mine("00000000-0000-4000-8000-00000000beef")).toMatchObject({ ok: true, detail: { items: [], count: 0 } });
    expect(await mine(null as unknown as string)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });

  it("한 행의 칸: 금액·책·기한, 내부 열 없음", async () => {
    const c = await newCampaign();
    const id = await apply(U.A, c, 2);
    const x = await item(U.A, id);
    expect(x).toMatchObject({
      id, campaign_id: c, book_title: "원더풀 책", book_format: "print", quantity: 2, unit_price_krw: 15000, shipping_fee_krw: 3000,
      total_krw: 33000, order_status: "active", payment_status: "unpaid", refund_status: "none", display_status: "active",
      recruitment_status: "open", version: 1, received_krw: 0, last_report: null, refund: null, can_cancel: true, can_report_payment: true,
    });
    expect(typeof x.expires_at).toBe("string");
    expect(typeof x.payment_deadline_at).toBe("string");
    for (const k of ["user_id", "inventory_released_at", "idempotency_key", "reconciliation_ref", "verified_by", "admin_note"]) {
      expect(x, k).not.toHaveProperty(k);
    }
  });

  it("입금 알림 뒤: last_report, can_report_payment false, 취소는 가능(취소 요청)", async () => {
    const id = await apply(U.A, await newCampaign());
    expect((await svc("participation_report_payment", [U.A, id, await ver(id), "홍길동"])).ok).toBe(true);
    const x = await item(U.A, id);
    expect(x).toMatchObject({ payment_status: "reported", can_report_payment: false, can_cancel: true, last_report: { status: "reported", member_note: "홍길동" } });
    // 깃발대로 실제 함수도: 입금 알림 다시 → replay, 취소 → 취소 요청
    expect((await svc("participation_report_payment", [U.A, id, await ver(id), null])).replay).toBe(true);
    expect((await svc("participation_cancel", [U.A, id, await ver(id), null])).ok).toBe(true);
    expect(await item(U.A, id)).toMatchObject({ order_status: "cancellation_requested", display_status: "cancellation_requested", can_cancel: false });
  });

  it("기한 지남(정리 전): display_status expired, 입금 알림 불가 — 실제 함수도 막음", async () => {
    const id = await apply(U.A, await newCampaign());
    await exec(db, `update public.orders set expires_at = now() - interval '1 second' where id = '${id}'`);
    const x = await item(U.A, id);
    expect(x).toMatchObject({ order_status: "active", display_status: "expired", can_report_payment: false });
    expect((await svc("participation_report_payment", [U.A, id, await ver(id), null])).code).toBe("INVALID_TRANSITION");
    expect(await item(U.A, id)).toMatchObject({ order_status: "expired", display_status: "expired", can_cancel: false, can_report_payment: false });
  });

  it("입금 확인 → 취소 → 환불 접수: received_krw·refund", async () => {
    const id = await apply(U.A, await newCampaign());
    expect((await svc("participation_admin_verify_payment", [U.ADMIN, id, await ver(id), 18000, "대사"])).ok).toBe(true);
    expect(await item(U.A, id)).toMatchObject({ payment_status: "verified", received_krw: 18000, can_cancel: true, can_report_payment: false });
    expect((await svc("participation_admin_cancel_order", [U.ADMIN, id, await ver(id), "관리자"])).ok).toBe(true);
    expect(await item(U.A, id)).toMatchObject({ order_status: "cancelled", refund_status: "requested", refund: { amount_krw: 18000, status: "requested" }, can_cancel: false });
  });

  it("바로 취소(입금 전) 뒤: cancelled, 깃발 모두 false", async () => {
    const id = await apply(U.A, await newCampaign());
    expect((await svc("participation_cancel", [U.A, id, await ver(id), "일정"])).message).toBe("취소했습니다.");
    expect(await item(U.A, id)).toMatchObject({ order_status: "cancelled", can_cancel: false, can_report_payment: false });
  });

  it("권한: service_role만 실행, anon·authenticated 불가", async () => {
    const r = await one(`select has_function_privilege('service_role', 'public.participation_member_orders(uuid,uuid)', 'EXECUTE') sr,
      has_function_privilege('anon', 'public.participation_member_orders(uuid,uuid)', 'EXECUTE') an,
      has_function_privilege('authenticated', 'public.participation_member_orders(uuid,uuid)', 'EXECUTE') au`);
    expect(r).toEqual({ sr: true, an: false, au: false });
  });
});

// R2: 즉시 끄기 DB 스위치·입금 계좌. 계좌 값은 모두 가짜(실제 계좌 아님).
const FAKE1 = { bank: "가짜은행", number: "000-1111-2222-31", holder: "시험예금주" };
const FAKE2 = { bank: "모의은행", number: "999 8888 7777 64", holder: "모의주인" };
const outboxKinds = async (kind: string) =>
  (await run(db, null, null, "select payload from public.notification_outbox where kind = $1 order by seq", [kind])).rows.map((r) => r.payload as Item);
const audits = async (action: string) =>
  (await run(db, null, null, "select reason, detail, target_id from public.audit_events where action = $1 order by id", [action])).rows;
const save = (p: { id?: string | null; bank?: string; number?: string; holder?: string; isDefault?: boolean; active?: boolean; reason?: string | null }, actor: string = U.ADMIN) =>
  svc("participation_admin_save_bank_account", [
    actor, p.id ?? null, p.bank ?? FAKE1.bank, p.number ?? FAKE1.number, p.holder ?? FAKE1.holder,
    p.isDefault ?? false, p.active ?? true, p.reason === undefined ? "시험" : p.reason,
  ]);
const denied = async (role: string, sql: string) => {
  await db.exec("begin");
  try {
    await db.exec(`set local role ${role}`);
    await db.query(sql);
    return false;
  } catch (e) {
    return /permission denied/.test(String((e as Error).message));
  } finally {
    await db.exec("rollback");
  }
};

describe("R2 즉시 끄기 DB 스위치", () => {
  it("기본 꺼짐, 관리자만 보기·바꾸기, 사유 필수, 같은 값은 replay(기록 안 늘어남), 바꾸면 감사·알림", async () => {
    const live = async () => (await one("select public.participation_live_enabled() v")).v;
    expect(await live()).toBe(false);
    expect(await svc("participation_admin_get_live_switch", [U.A])).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(await svc("participation_admin_get_live_switch", [U.ADMIN])).toMatchObject({ ok: true, detail: { live_enabled: false } });
    expect(await svc("participation_admin_set_live_switch", [U.A, true, "켬"])).toMatchObject({ code: "FORBIDDEN" });
    expect(await svc("participation_admin_set_live_switch", [U.ADMIN, true, "  "])).toMatchObject({ code: "INVALID_INPUT" });
    expect(await svc("participation_admin_set_live_switch", [U.ADMIN, null, "켬"])).toMatchObject({ code: "INVALID_INPUT" });
    expect(await svc("participation_admin_set_live_switch", [U.ADMIN, true, "x".repeat(501)])).toMatchObject({ code: "INVALID_INPUT" });
    expect(await svc("participation_admin_set_live_switch", [U.ADMIN, false, "이미 꺼짐"])).toMatchObject({ ok: true, replay: true });
    expect(await audits("participation.live_switch")).toHaveLength(0);

    expect(await svc("participation_admin_set_live_switch", [U.ADMIN, true, "시험 켬"])).toMatchObject({ ok: true, replay: false, detail: { live_enabled: true } });
    expect(await live()).toBe(true);
    expect(await svc("participation_admin_set_live_switch", [U.ADMIN, true, "또"])).toMatchObject({ replay: true });
    expect(await svc("participation_admin_set_live_switch", [U.ADMIN, false, "바로 끔"])).toMatchObject({ ok: true, message: "실거래를 바로 껐습니다." });
    expect(await live()).toBe(false);
    const a = await audits("participation.live_switch");
    expect(a.map((x) => [x.reason, (x.detail as Item).to])).toEqual([["시험 켬", true], ["바로 끔", false]]);
    expect((await outboxKinds("admin.live_switch_changed")).map((p) => p.live_enabled)).toEqual([true, false]);
    expect(await svc("participation_admin_get_live_switch", [U.ADMIN])).toMatchObject({ detail: { live_enabled: false, reason: "바로 끔" } });
  });

  it("표는 클라이언트·service_role이 직접 못 읽고 못 바꿈(함수로만)", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(await denied(role, "select * from public.participation_live_switch"), role).toBe(true);
      expect(await denied(role, "update public.participation_live_switch set live_enabled = true"), role).toBe(true);
    }
  });
});

describe("R2 입금 계좌", () => {
  it("만들기·검사·기본 하나만·감사와 알림엔 끝 네 자리만", async () => {
    expect(await save({}, U.A)).toMatchObject({ code: "FORBIDDEN" });
    expect(await save({ reason: null })).toMatchObject({ code: "INVALID_INPUT" });
    for (const number of ["12345", "abc-1234-5678", "1234--5678", "-123456", "123456-", "1".repeat(41)]) {
      expect(await save({ number }), number).toMatchObject({ code: "INVALID_INPUT" });
    }
    expect(await save({ bank: " " })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await save({ holder: "가".repeat(41) })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await save({ isDefault: true, active: false })).toMatchObject({ code: "INVALID_INPUT" });

    const r1 = await save({ isDefault: true, reason: "첫 계좌" });
    expect(r1).toMatchObject({ ok: true, message: "입금 계좌를 만들었습니다." });
    const id1 = String(r1.detail!.id);
    const r2 = await save({ bank: FAKE2.bank, number: FAKE2.number, holder: FAKE2.holder, isDefault: true, reason: "둘째를 기본으로" });
    const id2 = String(r2.detail!.id);
    const list = await svc("participation_admin_list_bank_accounts", [U.ADMIN]);
    expect(list.detail!.default_id).toBe(id2);
    const items = list.detail!.items as Item[];
    expect(items.find((x) => x.id === id2)).toMatchObject({ account_number: "9998888777764", is_default: true }); // 빈칸은 빼고 저장
    expect(items.find((x) => x.id === id1)).toMatchObject({ account_number: FAKE1.number, is_default: false, active: true });
    expect(await svc("participation_admin_list_bank_accounts", [U.A])).toMatchObject({ code: "FORBIDDEN" });

    const created = await audits("bank_account.create");
    expect(created.map((x) => (x.detail as Item).last4)).toEqual(["2231", "7764"]);
    const texts = JSON.stringify([created, await outboxKinds("admin.bank_account_changed")]);
    expect(texts).not.toContain("1111-2222");
    expect(texts).not.toContain("88887777");
    expect((await outboxKinds("admin.bank_account_changed")).map((p) => p.last4)).toEqual(["2231", "7764"]);

    // 같은 값 다시 → replay, 기록 안 늘어남
    expect(await save({ id: id1, reason: "그대로" })).toMatchObject({ ok: true, replay: true });
    expect(await audits("bank_account.change")).toHaveLength(0);
    // 번호 바꿈 → 이전·새 끝 네 자리
    expect(await save({ id: id1, number: "000-1111-2222-99", reason: "번호 정정" })).toMatchObject({ ok: true, message: "입금 계좌를 바꿨습니다." });
    expect((await audits("bank_account.change"))[0]!.detail).toMatchObject({ old_last4: "2231", last4: "2299", number_changed: true, holder_changed: false });
    expect(await save({ id: "00000000-0000-4000-8000-00000000dead" })).toMatchObject({ code: "FORBIDDEN" });
  });

  it("캠페인 계좌: 사용 중인 계좌만, 진행 중 캠페인이 쓰는 계좌는 끌 수 없음, 같은 값 replay, 감사", async () => {
    const acc = String((await save({ number: "123-456-7890", reason: "캠페인용" })).detail!.id);
    const c = await newCampaign();
    expect(await svc("participation_admin_set_campaign_account", [U.A, c, acc, "x"])).toMatchObject({ code: "FORBIDDEN" });
    expect(await svc("participation_admin_set_campaign_account", [U.ADMIN, c, acc, " "])).toMatchObject({ code: "INVALID_INPUT" });
    expect(await svc("participation_admin_set_campaign_account", [U.ADMIN, "00000000-0000-4000-8000-00000000dead", acc, "x"])).toMatchObject({ code: "FORBIDDEN" });
    expect(await svc("participation_admin_set_campaign_account", [U.ADMIN, c, acc, "이 캠페인은 이 계좌"])).toMatchObject({ ok: true });
    expect(await svc("participation_admin_set_campaign_account", [U.ADMIN, c, acc, "또"])).toMatchObject({ replay: true });
    expect((await audits("campaign.payment_account")).at(-1)!.detail).toMatchObject({ last4: "7890", uses_default: false });
    expect(await save({ id: acc, number: "123-456-7890", active: false, reason: "끄기" })).toMatchObject({ code: "CONFLICT" });
    // 기본 계좌로 되돌린 뒤엔 끌 수 있고, 꺼진 계좌는 고를 수 없음
    expect(await svc("participation_admin_set_campaign_account", [U.ADMIN, c, null, "기본으로"])).toMatchObject({ ok: true });
    expect(await save({ id: acc, number: "123-456-7890", active: false, reason: "끄기" })).toMatchObject({ ok: true });
    expect(await svc("participation_admin_set_campaign_account", [U.ADMIN, c, acc, "다시"])).toMatchObject({ code: "INVALID_INPUT" });
  });

  it("표·캠페인 열은 클라이언트·service_role이 직접 못 읽음", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect(await denied(role, "select account_number from public.participation_bank_accounts"), role).toBe(true);
    }
    for (const role of ["anon", "authenticated"]) {
      expect(await denied(role, "select payment_account_id from public.campaigns"), role).toBe(true);
    }
  });

  it("회원 목록: 진행 중(입금 전·입금 알림) 주문에만 계좌, 캠페인 계좌 > 기본 계좌, 끝난 주문·기한 지남엔 없음", async () => {
    const list = await svc("participation_admin_list_bank_accounts", [U.ADMIN]);
    const def = (list.detail!.items as Item[]).find((x) => x.is_default)!;
    const c = await newCampaign();
    const unpaid = await apply(U.A, c);
    expect((await item(U.A, unpaid)).payment_account).toEqual({ bank_name: def.bank_name, account_number: def.account_number, holder_name: def.holder_name });

    const own = String((await save({ bank: "캠페인은행", number: "555-000-1234", holder: "캠페인주인", reason: "전용" })).detail!.id);
    expect((await svc("participation_admin_set_campaign_account", [U.ADMIN, c, own, "전용 계좌"])).ok).toBe(true);
    expect((await item(U.A, unpaid)).payment_account).toEqual({ bank_name: "캠페인은행", account_number: "555-000-1234", holder_name: "캠페인주인" });

    const reported = await apply(U.A, c);
    expect((await svc("participation_report_payment", [U.A, reported, await ver(reported), null])).ok).toBe(true);
    expect((await item(U.A, reported)).payment_account).toMatchObject({ account_number: "555-000-1234" });

    const verified = await apply(U.A, c);
    expect((await svc("participation_admin_verify_payment", [U.ADMIN, verified, await ver(verified), 18000, "대사"])).ok).toBe(true);
    expect((await item(U.A, verified)).payment_account).toBeNull();

    const cancelled = await apply(U.A, c);
    expect((await svc("participation_cancel", [U.A, cancelled, await ver(cancelled), null])).ok).toBe(true);
    expect((await item(U.A, cancelled)).payment_account).toBeNull();

    const overdue = await apply(U.A, c);
    await exec(db, `update public.orders set expires_at = now() - interval '1 second' where id = '${overdue}'`);
    expect((await item(U.A, overdue)).payment_account).toBeNull();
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
union all select 'fpriv', p.proname || ':' || r.rolname, has_function_privilege(r.oid, p.oid, 'EXECUTE')::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r where n.nspname = 'public' and r.rolname in ('anon', 'authenticated', 'service_role')
union all select 'con', r.relname || '.' || co.conname, pg_get_constraintdef(co.oid) from pg_constraint co join pg_class r on r.oid = co.conrelid join pg_namespace n on n.oid = r.relnamespace where n.nspname = 'public' and co.contype <> 'n'
union all select 'rel', c.relname, c.relkind::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'i')
union all select 'col', table_name || '.' || column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = 'campaigns'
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

describe("migration 멈춤 조건과 운영 준비물 왕복", () => {
  it("F04 함수가 없으면 멈추고 아무것도 안 바뀜", async () => {
    const d = await dbUpTo(false);
    await d.exec("drop function public.participation_report_payment(uuid, uuid, integer, text)");
    const s0 = await snap(d);
    expect(await fails(d, `begin; ${MIG} commit;`)).toContain("회원 준비 멈춤");
    expect(await snap(d)).toBe(s0);
    expect((await pre(d)).state).toBe("partial");
    await d.close();
  });

  it("PRECHECK before → APPLY → after → 다시 APPLY 멈춤 → ROLLBACK → 목록 = 적용 전 → 다시 ROLLBACK 멈춤 → 다시 APPLY", async () => {
    const d = await dbUpTo(false);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false });
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await pre(d)).toMatchObject({ state: "after", ok_to_apply: false, applied_ok: true, sr_exec: 7, client_exec: 0, hidden_exec: false, new_objects: 11 });
    const ref = await dbUpTo(true);
    expect(await snap(d)).toBe(await snap(ref));
    await ref.close();
    const s1 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("새 객체가 이미 있습니다");
    expect(await snap(d)).toBe(s1);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await snap(d)).toBe(s0);
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("회원 준비 ROLLBACK 멈춤");
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect((await pre(d)).applied_ok).toBe(true);
    await d.close();
  });

  it("알림 종류 목록이 옛 15개와 다르면 멈추고 아무것도 안 바뀜", async () => {
    const d = await dbUpTo(false);
    await d.exec(`alter table public.notification_outbox drop constraint notification_outbox_kind_check;
      alter table public.notification_outbox add constraint notification_outbox_kind_check check (kind in ('member.order_applied', 'admin.goal_reached'))`);
    const s0 = await snap(d);
    expect(await fails(d, `begin; ${MIG} commit;`)).toContain("알림 종류 목록이 예상과 다릅니다");
    expect(await snap(d)).toBe(s0);
    expect((await pre(d)).state).toBe("partial");
    await d.close();
  });

  it("새 종류 알림이 쌓인 뒤 ROLLBACK: 객체는 지우고 알림 종류 목록은 넓힌 채로(대기열은 못 지움)", async () => {
    const d = await dbUpTo(false);
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    await d.exec(`insert into auth.users (id, email_confirmed_at) values ('${U.ADMIN}', now());
      update public.profiles set approval_status = 'approved' where id = '${U.ADMIN}';
      insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin');`);
    expect(((await d.query("select public.participation_admin_set_live_switch($1, true, 'x') r", [U.ADMIN])).rows[0]!.r as Res).ok).toBe(true);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    const s1 = await snap(d);
    const before = s0.split("\n");
    const diff = s1.split("\n").filter((l) => !before.includes(l));
    expect(diff).toHaveLength(1);
    expect(diff[0]).toContain("notification_outbox_kind_check");
    expect(diff[0]).toContain("admin.live_switch_changed");
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, new_objects: 0, kinds_old: false, kinds_new: true });
    // 검수 낮은 것 1: 이 상태에서 다시 APPLY 가능
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect((await pre(d)).applied_ok).toBe(true);
    await d.close();
  });

  it("권한이 새면 PRECHECK partial(authenticated 실행 허용)", async () => {
    const d = await dbUpTo(true);
    await d.exec("grant execute on function public.participation_member_orders(uuid, uuid) to authenticated");
    expect(await pre(d)).toMatchObject({ state: "partial", applied_ok: false, client_exec: 1 });
    await d.close();
  });
});
