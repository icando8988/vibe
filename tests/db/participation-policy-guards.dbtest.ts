/**
 * F03 R4 켜기 전 고칠 점 2 (20261209155000_participation_policy_guards.sql).
 * 가. 입금 기한은 모집 기간 안(시작 < 기한 <= 마감). 나. 목표 기준은 verified만.
 * 운영 적용 때 멈춤 조건(옛 제약 정의 다름, applied 행, 기한이 기간 밖인 행)도 R4 이전 상태로 되돌려 확인한다.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PARTICIPATION_POLICY as P } from "@/lib/domain/participation-policy";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const R4_FILE = "supabase/migrations/20261209155000_participation_policy_guards.sql";
const USER = "00000000-0000-4000-8000-0000000000a1";
let db: Db;
let bookId = "";
let keySeq = 0;

async function one(sql: string, params: unknown[] = []): Promise<Record<string, unknown>> {
  return (await run(db, null, null, sql, params)).rows[0] ?? {};
}

/** 모집 시작 1시간 전, 마감은 closes(SQL 식). 기한 열은 deadline(SQL 식)이 있을 때만 넣는다. */
async function insertCampaign(closes: string, deadline?: string, goalBasis?: string): Promise<{ code?: string; id?: string }> {
  const cols = ["book_id", "channel", "unit_price_krw", "opens_at", "closes_at", "review_status", "recruitment_status"];
  const vals = ["$1", "'direct'", "12000", "now() - interval '1 hour'", closes, "'approved'", "'open'"];
  if (deadline !== undefined) {
    cols.push("payment_deadline_at");
    vals.push(deadline);
  }
  if (goalBasis !== undefined) {
    cols.push("goal_basis");
    vals.push(goalBasis);
  }
  const r = await write(`insert into public.campaigns (${cols.join(", ")}) values (${vals.join(", ")}) returning id`, [bookId]);
  return r.code ? { code: r.code } : { id: String(r.rows![0]!.id) };
}

/** 바로 저장(커밋)한다. 실패하면 오류 코드만 돌려준다. run()은 늘 되돌리므로 저장 뒤 읽기에는 이것을 쓴다. */
async function write(sql: string, params: unknown[] = []): Promise<{ code?: string; rows?: Record<string, unknown>[] }> {
  try {
    const r = await db.query(sql, params);
    return { rows: r.rows as Record<string, unknown>[] };
  } catch (e) {
    return { code: String((e as { code?: string }).code) };
  }
}

beforeAll(async () => {
  db = await freshDb();
  await exec(db, `insert into auth.users (id, email_confirmed_at) values ('${USER}', now());
                  update public.profiles set approval_status = 'active' where id = '${USER}';`);
  const p = await db.query(`insert into public.projects (slug, title, publication_status) values ('r4', 'R4', 'published') returning id`);
  const b = await db.query(
    `insert into public.books (project_id, slug, title, format, publication_status) values ($1, 'r4-print', '책', 'print', 'published') returning id`,
    [p.rows[0]!.id],
  );
  bookId = String(b.rows[0]!.id);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("제약 정의", () => {
  it("목표 기준 제약은 verified만, 입금 기한 제약은 시작 < 기한 <= 마감", async () => {
    const rows = (
      await run(
        db,
        null,
        null,
        `select conname, pg_get_constraintdef(oid) d from pg_constraint where conrelid = 'public.campaigns'::regclass
           and conname in ('campaigns_goal_basis_check', 'campaigns_payment_deadline_window') order by 1`,
      )
    ).rows;
    expect(rows).toEqual([
      { conname: "campaigns_goal_basis_check", d: "CHECK (((goal_basis IS NULL) OR (goal_basis = 'verified'::text)))" },
      {
        conname: "campaigns_payment_deadline_window",
        d: "CHECK (((payment_deadline_at IS NULL) OR (((closes_at IS NULL) OR (payment_deadline_at <= closes_at)) AND ((opens_at IS NULL) OR (payment_deadline_at > opens_at)))))",
      },
    ]);
  });
});

describe("가. 입금 기한은 모집 기간 안", () => {
  it("검수 장면: 마감 2시간 뒤 + 기한 30일은 저장 거절(23514)", async () => {
    expect((await insertCampaign("now() + interval '2 hours'", "now() + interval '30 days'")).code).toBe("23514");
  });

  it("경계: 기한 = 마감은 받고, 마감 + 1초는 거절", async () => {
    expect((await insertCampaign("now() + interval '2 days'", "now() + interval '2 days'")).id).toBeTruthy();
    expect((await insertCampaign("now() + interval '2 days'", "now() + interval '2 days 1 second'")).code).toBe("23514");
  });

  it("경계: 기한 = 시작은 거절, 시작 + 1초는 받는다", async () => {
    expect((await insertCampaign("now() + interval '2 days'", "now() - interval '1 hour'")).code).toBe("23514");
    expect((await insertCampaign("now() + interval '2 days'", "now() - interval '59 minutes 59 seconds'")).id).toBeTruthy();
  });

  it("기한을 비우면 마감으로 채워져 통과(R3 트리거)", async () => {
    const c = await insertCampaign("now() + interval '2 hours'", "null");
    expect((await one("select payment_deadline_at = closes_at same from public.campaigns where id = $1", [c.id])).same).toBe(true);
  });

  it("마감을 앞당기면: 같던 기한은 따라가고, 따로 둔 기한이 새 마감보다 늦으면 저장 거절", async () => {
    const same = await insertCampaign("now() + interval '5 days'");
    expect((await write("update public.campaigns set closes_at = closes_at - interval '3 days' where id = $1", [same.id])).code).toBeUndefined();
    expect((await one("select payment_deadline_at = closes_at same from public.campaigns where id = $1", [same.id])).same).toBe(true);

    const apart = await insertCampaign("now() + interval '5 days'", "now() + interval '4 days'");
    const r = await write("update public.campaigns set closes_at = closes_at - interval '3 days' where id = $1", [apart.id]);
    expect(r.code).toBe("23514");
    expect((await one("select closes_at - payment_deadline_at gap from public.campaigns where id = $1", [apart.id])).gap).toBeTruthy();
  });

  it("신청 예약 만료가 모집 마감을 넘지 않는다(마감 2시간 뒤 캠페인)", async () => {
    const c = await insertCampaign("now() + interval '2 hours'");
    await db.exec("begin");
    try {
      await db.exec("set local role service_role");
      const r = (
        await db.query("select public.participation_apply($1, $2, 1, $3, $4) r", [USER, c.id, `r4-key-${String(++keySeq).padStart(12, "0")}`, P.version])
      ).rows[0]!.r as { ok: boolean; order: { id: string } };
      await db.exec("commit");
      expect(r.ok).toBe(true);
      const row = await one(
        "select o.expires_at <= c.closes_at in_window, o.expires_at = c.closes_at at_close from public.orders o join public.campaigns c on c.id = o.campaign_id where o.id = $1",
        [r.order.id],
      );
      expect(row).toEqual({ in_window: true, at_close: true });
    } catch (e) {
      await db.exec("rollback");
      throw e;
    }
  });
});

describe("나. 목표 기준은 verified만", () => {
  it("applied는 넣기·바꾸기 모두 거절, verified와 비움은 받는다", async () => {
    expect((await insertCampaign("now() + interval '2 days'", undefined, "'applied'")).code).toBe("23514");
    const c = await insertCampaign("now() + interval '2 days'", undefined, "'verified'");
    expect(c.id).toBeTruthy();
    expect((await write("update public.campaigns set goal_basis = 'applied' where id = $1", [c.id])).code).toBe("23514");
    expect((await write("update public.campaigns set goal_basis = null where id = $1", [c.id])).code).toBeUndefined();
  });
});

describe("운영 적용 때 멈춤 조건(R4 이전 상태로 되돌려 다시 적용)", () => {
  const PRE_R4 = `alter table public.campaigns drop constraint campaigns_payment_deadline_window;
    alter table public.campaigns drop constraint campaigns_goal_basis_check;
    alter table public.campaigns add constraint campaigns_goal_basis_check check (goal_basis is null or goal_basis in ('verified', 'applied'));`;

  /** 한 트랜잭션 안에서 R4 이전으로 되돌리고 setup을 한 뒤 R4를 적용하고, 결과와 상관없이 되돌린다. */
  async function applyR4After(setup: string): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
    await db.exec("begin");
    try {
      await db.exec(PRE_R4);
      if (setup) await db.query(setup, [bookId]);
      await db.exec(readFileSync(R4_FILE, "utf8"));
      return { ok: true };
    } catch (e) {
      const err = e as { code?: string; message?: string };
      return { ok: false, code: String(err.code), message: String(err.message) };
    } finally {
      await db.exec("rollback");
    }
  }

  it("깨끗한 상태면 적용된다(같은 제약이 다시 생김)", async () => {
    expect(await applyR4After("")).toEqual({ ok: true });
  });

  it("applied 캠페인이 하나라도 있으면 멈춘다", async () => {
    const r = await applyR4After(
      `insert into public.campaigns (book_id, channel, opens_at, closes_at, goal_basis) values ($1, 'direct', now(), now() + interval '1 day', 'applied')`,
    );
    expect(r).toMatchObject({ ok: false, code: "23514" });
    expect((r as { message: string }).message).toContain("applied 캠페인이 1개");
  });

  it("입금 기한이 마감보다 늦은 캠페인이 있으면 멈춘다", async () => {
    const r = await applyR4After(
      `insert into public.campaigns (book_id, channel, opens_at, closes_at, payment_deadline_at)
         values ($1, 'direct', now(), now() + interval '2 hours', now() + interval '30 days')`,
    );
    expect(r).toMatchObject({ ok: false, code: "23514" });
    expect((r as { message: string }).message).toContain("입금 기한이 모집 기간 밖인 캠페인이 1개");
  });

  it("옛 제약 값 목록이 다르면(예: 다른 값이 더 있음) 멈춘다", async () => {
    await db.exec("begin");
    try {
      await db.exec(PRE_R4);
      await db.exec(`alter table public.campaigns drop constraint campaigns_goal_basis_check;
        alter table public.campaigns add constraint campaigns_goal_basis_check check (goal_basis is null or goal_basis in ('verified', 'applied', 'pledged'));`);
      let err: { code?: string; message?: string } = {};
      try {
        await db.exec(readFileSync(R4_FILE, "utf8"));
      } catch (e) {
        err = e as typeof err;
      }
      expect(err.code).toBe("23514");
      expect(String(err.message)).toContain("정의가 예상과 다릅니다");
    } finally {
      await db.exec("rollback");
    }
  });
});
