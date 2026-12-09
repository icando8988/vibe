/**
 * F03 R3 참여 정책 값 반영(DEC-002·003, 20261209140000_participation_policy_values.sql).
 * 실거래 스위치는 그대로 꺼짐(앱 상수). 여기서는 DB 값·기본값·입금 기한 트리거·기존 행 채우기를 본다.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PARTICIPATION_POLICY as P } from "@/lib/domain/participation-policy";
import { exec, freshDb, migrationFiles, run, type Db } from "./harness.mjs";

let db: Db;
const USER = "00000000-0000-4000-8000-0000000000a1";
const R3_FILE = migrationFiles().find((f) => f.endsWith("20261209140000_participation_policy_values.sql"))!;
let bookId = "";

async function one(sql: string, params: unknown[] = []): Promise<Record<string, unknown>> {
  return (await run(db, null, null, sql, params)).rows[0] ?? {};
}

/** 정책 열을 비운 채(= 관리자가 비워 둔) 캠페인. 기본값·트리거가 채운다. */
async function bareCampaign(extra = ""): Promise<string> {
  const r = await db.query(
    `insert into public.campaigns (book_id, channel, unit_price_krw, shipping_fee_krw, max_qty, min_goal_qty, opens_at, closes_at,
       review_status, recruitment_status ${extra ? ", " + extra.split("=")[0] : ""})
     values ($1, 'direct', 12000, 3000, 50, 10, now() - interval '1 hour', now() + interval '10 days', 'approved', 'open'
       ${extra ? ", " + extra.split("=").slice(1).join("=") : ""})
     returning id`,
    [bookId],
  );
  return String(r.rows[0]!.id);
}

beforeAll(async () => {
  db = await freshDb();
  await exec(db, `insert into auth.users (id, email_confirmed_at) values ('${USER}', now());
                  update public.profiles set approval_status = 'active' where id = '${USER}';`);
  const p = await db.query(`insert into public.projects (slug, title, publication_status) values ('r3', 'R3', 'published') returning id`);
  const b = await db.query(
    `insert into public.books (project_id, slug, title, format, publication_status) values ($1, 'r3-print', '책', 'print', 'published') returning id`,
    [p.rows[0]!.id],
  );
  bookId = String(b.rows[0]!.id);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("정책 한 줄 = 결정 값 = TS 상수", () => {
  it("participation_policy가 DEC-002·003 결정과 같다", async () => {
    expect(await one("select policy_version, payment_method, fee_rate_bp, fee_payer, payment_order, shortfall_action, decision_ref from public.participation_policy")).toEqual({
      policy_version: P.version,
      payment_method: P.paymentMethod,
      fee_rate_bp: P.feeRateBp,
      fee_payer: P.feePayer,
      payment_order: P.paymentOrder,
      shortfall_action: P.shortfallAction,
      decision_ref: P.decisionRef,
    });
  });

  it("결정 숫자: 수수료 10%·판매자, 72시간, 기본 5권, 입금 확인 기준, 마감 = 입금 기한", () => {
    expect(P.feeRateBp / 100).toBe(10);
    expect(P.feePayer).toBe("seller");
    expect(P.reservationTtlHours).toBe(72);
    expect(P.perUserLimitDefault).toBe(5);
    expect(P.goalBasis).toBe("verified");
    expect(P.paymentDeadline).toBe("closes_at");
    expect(P.shortfallAction).toBe("refund_all");
  });

  it("캠페인 열 기본값이 결정과 같다", async () => {
    const r = await run(
      db,
      null,
      null,
      `select column_name, column_default from information_schema.columns
        where table_schema = 'public' and table_name = 'campaigns' and column_name in ('goal_basis', 'reservation_ttl', 'per_user_limit')
        order by column_name`,
    );
    const d = Object.fromEntries(r.rows.map((x) => [x.column_name, String(x.column_default)]));
    expect(d.goal_basis).toContain(`'${P.goalBasis}'`);
    expect(d.per_user_limit).toBe(String(P.perUserLimitDefault));
    expect(d.reservation_ttl).toContain(`${P.reservationTtlHours}:00:00`);
  });

  it("정책 값이 이미 있으면 R3 migration은 덮지 않고 멈춘다(23514)", async () => {
    let code = "";
    await db.exec("begin");
    try {
      await db.exec(readFileSync(R3_FILE, "utf8"));
    } catch (e) {
      code = String((e as { code?: string }).code);
    } finally {
      await db.exec("rollback");
    }
    expect(code).toBe("23514");
    expect((await one("select policy_version from public.participation_policy")).policy_version).toBe(P.version);
  });
});

describe("캠페인 기본값과 입금 기한 트리거", () => {
  it("비워 두면 목표 기준 verified, 72시간, 5권, 입금 기한 = 모집 마감", async () => {
    const c = await bareCampaign();
    expect(
      await one(
        `select goal_basis, per_user_limit, reservation_ttl = interval '72 hours' ttl, payment_deadline_at = closes_at same
           from public.campaigns where id = $1`,
        [c],
      ),
    ).toEqual({ goal_basis: "verified", per_user_limit: 5, ttl: true, same: true });
  });

  it("관리자가 정한 1인 상한은 그대로", async () => {
    const c = await bareCampaign("per_user_limit=2");
    expect((await one("select per_user_limit from public.campaigns where id = $1", [c])).per_user_limit).toBe(2);
  });

  it("마감을 옮기면 같던 입금 기한도 따라간다", async () => {
    const c = await bareCampaign();
    await exec(db, "update public.campaigns set closes_at = closes_at + interval '2 days' where id = $1", [c]);
    expect((await one("select payment_deadline_at = closes_at same from public.campaigns where id = $1", [c])).same).toBe(true);
  });

  it("관리자가 일부러 다르게 둔 입금 기한은 마감을 옮겨도 덮지 않는다", async () => {
    const c = await bareCampaign("payment_deadline_at=now() + interval '3 days'");
    const before = await one("select payment_deadline_at from public.campaigns where id = $1", [c]);
    await exec(db, "update public.campaigns set closes_at = closes_at + interval '1 day' where id = $1", [c]);
    const after = await one("select payment_deadline_at, payment_deadline_at = closes_at same from public.campaigns where id = $1", [c]);
    expect(after.payment_deadline_at).toEqual(before.payment_deadline_at);
    expect(after.same).toBe(false);
  });

  it("마감과 입금 기한을 한 번에 함께 바꾸면 넣은 값을 쓴다", async () => {
    const c = await bareCampaign();
    await exec(
      db,
      "update public.campaigns set closes_at = closes_at + interval '1 day', payment_deadline_at = closes_at - interval '1 day' where id = $1",
      [c],
    );
    const r = await one("select closes_at - payment_deadline_at gap from public.campaigns where id = $1", [c]);
    expect(String(r.gap)).toContain("2 days");
  });

  it("입금 기한을 비우면 마감으로 다시 채운다", async () => {
    const c = await bareCampaign("payment_deadline_at=now() + interval '3 days'");
    await exec(db, "update public.campaigns set payment_deadline_at = null where id = $1", [c]);
    expect((await one("select payment_deadline_at = closes_at same from public.campaigns where id = $1", [c])).same).toBe(true);
  });

  it("트리거 함수는 아무 역할도 직접 실행할 수 없다", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      expect((await one("select has_function_privilege($1, 'public.campaigns_payment_deadline_follow()', 'EXECUTE') v", [role])).v).toBe(false);
    }
  });
});

describe("정책 값이 채워진 뒤 신청(실거래 스위치와 별개로 DB 함수만)", () => {
  async function apply(campaign: string, qty: number, key: string, version: string) {
    await db.exec("begin");
    try {
      await db.exec("set local role service_role");
      const r = await db.query("select public.participation_apply($1, $2, $3, $4, $5) r", [USER, campaign, qty, key, version]);
      await db.exec("commit");
      return r.rows[0]!.r as { ok: boolean; code: string | null; order: { id: string } | null };
    } catch (e) {
      await db.exec("rollback");
      throw e;
    }
  }

  it("정책 열을 비운 캠페인도 기본값으로 신청을 받고, 만료 = 지금 + 72시간(입금 기한 이내)", async () => {
    const c = await bareCampaign();
    const r = await apply(c, 1, "r3-key-000000000000001", P.version);
    expect(r).toMatchObject({ ok: true, code: null });
    const o = await one(
      "select abs(extract(epoch from (expires_at - (created_at + interval '72 hours')))) < 1 ttl_ok, policy_version from public.orders where id = $1",
      [r.order!.id],
    );
    expect(o).toEqual({ ttl_ok: true, policy_version: P.version });
  });

  it("기본 5권: 6권은 INVALID_QUANTITY", async () => {
    const c = await bareCampaign();
    expect((await apply(c, 6, "r3-key-000000000000002", P.version)).code).toBe("INVALID_QUANTITY");
    expect((await apply(c, 5, "r3-key-000000000000003", P.version)).ok).toBe(true);
  });

  it("마감이 72시간보다 가까우면 만료는 입금 기한(= 마감)에서 멈춘다", async () => {
    const c = await bareCampaign();
    await exec(db, "update public.campaigns set closes_at = now() + interval '1 day' where id = $1", [c]);
    const r = await apply(c, 1, "r3-key-000000000000004", P.version);
    const o = await one(
      "select o.expires_at = c.closes_at same from public.orders o join public.campaigns c on c.id = o.campaign_id where o.id = $1",
      [r.order!.id],
    );
    expect(o.same).toBe(true);
  });

  it("옛 정책 버전으로 신청하면 CONFLICT", async () => {
    const c = await bareCampaign();
    expect((await apply(c, 1, "r3-key-000000000000005", "old-version")).code).toBe("CONFLICT");
  });

  it("구매자 금액은 책값+배송비 그대로(수수료는 판매자 정산에서 떼므로 더하지 않음)", async () => {
    const c = await bareCampaign();
    const r = await apply(c, 2, "r3-key-000000000000006", P.version);
    expect((await one("select total_krw from public.orders where id = $1", [r.order!.id])).total_krw).toBe(12000 * 2 + 3000);
  });
});

describe("기존 캠페인 행 채우기(R3 적용 전 DB에 행이 있던 경우)", () => {
  it("비어 있는 열만 채우고, 이미 정한 값은 그대로 둔다", async () => {
    // 한 트랜잭션 안에서 R3 적용 전 상태(정책 빈 값, 기본값·트리거 없음)로 되돌린 뒤 R3를 다시 적용하고 되돌린다.
    await db.exec("begin");
    try {
      // R4(20261209155000) 이전 제약으로도 되돌린다(applied 허용, 입금 기한 범위 제약 없음).
      await db.exec(`drop trigger campaigns_payment_deadline_follow on public.campaigns;
        alter table public.campaigns drop constraint campaigns_payment_deadline_window;
        alter table public.campaigns drop constraint campaigns_goal_basis_check;
        alter table public.campaigns add constraint campaigns_goal_basis_check check (goal_basis is null or goal_basis in ('verified', 'applied'));
        alter table public.campaigns alter column goal_basis drop default;
        alter table public.campaigns alter column reservation_ttl drop default;
        alter table public.campaigns alter column per_user_limit drop default;
        update public.participation_policy set policy_version = null, payment_method = null, fee_rate_bp = null, fee_payer = null,
          payment_order = null, shortfall_action = null, decision_ref = null;`);
      await db.query(
        `insert into public.campaigns (id, book_id, channel, opens_at, closes_at, per_user_limit, goal_basis, reservation_ttl) values
           ('00000000-0000-4000-8000-0000000000f1', $1, 'direct', now(), now() + interval '5 days', null, null, null),
           ('00000000-0000-4000-8000-0000000000f2', $1, 'direct', now(), now() + interval '5 days', 3, 'applied', interval '24 hours')`,
        [bookId],
      );
      await db.exec(readFileSync(R3_FILE, "utf8"));
      const rows = (
        await db.query(
          `select id, goal_basis, per_user_limit, extract(epoch from reservation_ttl)::int / 3600 ttl_h, payment_deadline_at = closes_at same
             from public.campaigns where id in ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000f2') order by id`,
        )
      ).rows;
      expect(rows).toEqual([
        { id: "00000000-0000-4000-8000-0000000000f1", goal_basis: "verified", per_user_limit: 5, ttl_h: 72, same: true },
        { id: "00000000-0000-4000-8000-0000000000f2", goal_basis: "applied", per_user_limit: 3, ttl_h: 24, same: true },
      ]);
      expect((await db.query("select policy_version from public.participation_policy")).rows[0]!.policy_version).toBe(P.version);
    } finally {
      await db.exec("rollback");
    }
    expect((await one("select count(*)::int n from public.campaigns where id = '00000000-0000-4000-8000-0000000000f1'")).n).toBe(0);
  });
});
