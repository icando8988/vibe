/**
 * F03 참여·취소·수량 DB 함수 (BE-F03-JOIN-CANCEL-QTY-ON-0B74901F).
 * migration 20261209130000_participation_apply_cancel.sql을 PGlite 위에서 실제로 돌린다.
 *
 * 한계: PGlite는 연결이 하나라 진짜 동시 실행은 재현하지 못한다. 경합 시험(T05)은 같은 연결에서
 * 차례로 보내 "캠페인 잠금 아래에서 다시 센다"는 규칙의 결과(정확히 남은 수량만 성공)를 확인한다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;

const U = {
  A: "00000000-0000-4000-8000-0000000000a1",
  B: "00000000-0000-4000-8000-0000000000b2",
  PEND: "00000000-0000-4000-8000-0000000000c3",
  SUSP: "00000000-0000-4000-8000-0000000000d4",
  NONE: "00000000-0000-4000-8000-0000000000e5",
} as const;

interface OrderOut {
  id: string;
  campaign_id: string;
  quantity: number;
  total_krw: number;
  order_status: string;
  payment_status: string;
  expires_at: string | null;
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
const newKey = () => `f03-key-${String(++keySeq).padStart(12, "0")}`;

/** service_role로 한 문장을 실행하고 커밋한다(함수 결과를 다음 시험이 이어 쓰게). */
async function svc(sql: string, params: unknown[] = []): Promise<Record<string, unknown>> {
  await db.exec("begin");
  try {
    await db.exec("set local role service_role");
    const r = await db.query(sql, params);
    await db.exec("commit");
    return r.rows[0] ?? {};
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}

async function apply(user: string, campaign: string, qty: number, key = newKey(), version: string | null = "p1"): Promise<Res> {
  const row = await svc("select public.participation_apply($1, $2, $3, $4, $5) r", [user, campaign, qty, key, version]);
  return row.r as Res;
}

async function cancel(user: string, orderId: string, expectedVersion: number, reason: string | null = null): Promise<Res> {
  const row = await svc("select public.participation_cancel($1, $2, $3, $4) r", [user, orderId, expectedVersion, reason]);
  return row.r as Res;
}

async function summary(campaign: string): Promise<Record<string, unknown>> {
  const row = await svc("select public.participation_campaign_summary($1) r", [campaign]);
  return row.r as Record<string, unknown>;
}

async function one(sql: string, params: unknown[] = []): Promise<Record<string, unknown>> {
  const r = await run(db, null, null, sql, params);
  return r.rows[0] ?? {};
}

const count = async (sql: string, params: unknown[] = []) => Number((await one(sql, params)).n);

let bookPrint = "";
let bookEbook = "";
let bookDraft = "";

interface CampaignOpts {
  book?: string;
  channel?: "direct" | "external";
  price?: number;
  shipping?: number;
  maxQty?: number | null;
  minGoal?: number | null;
  goalBasis?: "verified" | null;
  perUserLimit?: number | null;
  ttlSec?: number | null;
  opensSec?: number;
  closesSec?: number;
  deadlineSec?: number | null;
  review?: string;
  recruitment?: string;
}

async function newCampaign(o: CampaignOpts = {}): Promise<string> {
  const external = o.channel === "external";
  const r = (await db.query(
    `insert into public.campaigns (book_id, channel, external_url, unit_price_krw, shipping_fee_krw, max_qty, min_goal_qty,
       goal_basis, per_user_limit, reservation_ttl, payment_deadline_at, opens_at, closes_at, review_status, recruitment_status)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9,
       case when $10::int is null then null else make_interval(secs => $10::int) end,
       case when $11::int is null then null else now() + make_interval(secs => $11::int) end,
       now() + make_interval(secs => $12::int), now() + make_interval(secs => $13::int), $14, $15)
     returning id`,
    [
      o.book ?? bookPrint,
      external ? "external" : "direct",
      external ? "https://funding.example/x" : null,
      o.price ?? 15000,
      o.shipping ?? 3000,
      o.maxQty === undefined ? 100 : o.maxQty,
      o.minGoal === undefined ? 10 : o.minGoal,
      o.goalBasis === undefined ? "verified" : o.goalBasis,
      o.perUserLimit === undefined ? 5 : o.perUserLimit,
      o.ttlSec === undefined ? 86_400 : o.ttlSec,
      // R4: 입금 기한은 마감 이하. 기본은 마감과 같게.
      o.deadlineSec === undefined ? (o.closesSec ?? 3 * 86_400) : o.deadlineSec,
      o.opensSec ?? -3600,
      o.closesSec ?? 3 * 86_400,
      o.review ?? "approved",
      o.recruitment ?? "open",
    ],
  )).rows[0] as { id: string } | undefined;
  if (!r) throw new Error("campaign insert failed");
  return r.id;
}

const FULL_POLICY = `update public.participation_policy set policy_version = 'p1', payment_method = 'manual_bank_transfer',
  fee_rate_bp = 1000, fee_payer = 'seller', payment_order = 'apply_then_pay', shortfall_action = 'refund_all'`;

beforeAll(async () => {
  db = await freshDb();
  // R3(20261209140000)가 결정 값을 채운다. 이 파일은 F03 규칙을 "결정 전(빈 값)" 상태부터 보므로 정책 한 줄을 비운다.
  // 실제 결정 값은 participation-policy-values.dbtest.ts가 본다.
  await exec(db, `update public.participation_policy set policy_version = null, payment_method = null, fee_rate_bp = null,
    fee_payer = null, payment_order = null, shortfall_action = null, decision_ref = null`);
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values
       ('${U.A}', now()), ('${U.B}', now()), ('${U.PEND}', null), ('${U.SUSP}', now());
     update public.profiles set approval_status = 'active' where id in ('${U.A}', '${U.B}');
     update public.profiles set approval_status = 'pending' where id = '${U.PEND}';
     update public.profiles set approval_status = 'suspended' where id = '${U.SUSP}';`,
  );
  const p = await db.query(
    `insert into public.projects (slug, title, publication_status) values ('f03-proj', 'F03', 'published') returning id`,
  );
  const projectId = String(p.rows[0]!.id);
  const b = await db.query(
    `insert into public.books (project_id, slug, title, format, publication_status) values
       ($1, 'f03-print', '종이책', 'print', 'published'),
       ($1, 'f03-ebook', '전자책', 'ebook', 'published'),
       ($1, 'f03-draft', '비공개', 'print', 'draft')
     returning id, format, publication_status`,
    [projectId],
  );
  for (const row of b.rows as { id: string; format: string; publication_status: string }[]) {
    if (row.publication_status === "draft") bookDraft = row.id;
    else if (row.format === "print") bookPrint = row.id;
    else bookEbook = row.id;
  }
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("권한: 실거래 길 없음", () => {
  const API = [
    "public.participation_apply(uuid, uuid, integer, text, text)",
    "public.participation_cancel(uuid, uuid, integer, text)",
    "public.participation_expire_due()",
    "public.participation_campaign_summary(uuid)",
  ];
  const HELPERS = [
    "public.participation_result(text, text, public.orders, boolean, jsonb)",
    "public.participation_apply_replay(public.orders, uuid, integer)",
    "public.participation_expire_campaign(uuid)",
  ];

  it("anon·authenticated는 함수를 실행할 수 없고 service_role만 API 네 개를 실행한다", async () => {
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

  it("authenticated가 직접 부르면 권한 오류(42501)", async () => {
    const r = await run(db, "authenticated", U.A, "select public.participation_apply($1, $2, 1, $3, 'p1')", [
      U.A,
      U.A,
      newKey(),
    ]);
    expect(r.ok).toBe(false);
    expect(r.code).toBe("42501");
  });

  it("API는 SECURITY DEFINER + 빈 search_path", async () => {
    const r = await run(
      db,
      null,
      null,
      `select proname, prosecdef, proconfig from pg_proc where pronamespace = 'public'::regnamespace
         and proname in ('participation_apply', 'participation_cancel', 'participation_expire_due', 'participation_campaign_summary')`,
    );
    expect(r.rows).toHaveLength(4);
    for (const row of r.rows) {
      expect(row.prosecdef, String(row.proname)).toBe(true);
      expect(row.proconfig, String(row.proname)).toEqual(['search_path=""']);
    }
  });

  it("R2·F04 orders: service_role 쓰기(INSERT·UPDATE·DELETE·TRUNCATE) 전부 회수, 읽기 유지", async () => {
    // R2에서 DELETE·TRUNCATE를, F04(20261209150000)에서 INSERT·UPDATE까지 회수했다. 주문 쓰기는 함수만.
    for (const p of ["DELETE", "TRUNCATE", "UPDATE", "INSERT"]) {
      expect((await one("select has_table_privilege('service_role', 'public.orders', $1) v", [p])).v, p).toBe(false);
    }
    expect((await one("select has_table_privilege('service_role', 'public.orders', 'SELECT') v")).v).toBe(true);
    expect((await run(db, "service_role", null, "delete from public.orders")).code).toBe("42501");
    expect((await run(db, "service_role", null, "truncate public.orders")).code).toBe("42501");
  });

  it("participation_policy: 클라이언트 접근 없음, service_role은 읽기만, (결정 전으로 비운 뒤) 값이 비어 있음", async () => {
    for (const role of ["anon", "authenticated"]) {
      for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
        expect((await one("select has_table_privilege($1, 'public.participation_policy', $2) v", [role, p])).v).toBe(false);
      }
    }
    expect((await one("select has_table_privilege('service_role', 'public.participation_policy', 'SELECT') v")).v).toBe(true);
    for (const p of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
      expect((await one("select has_table_privilege('service_role', 'public.participation_policy', $1) v", [p])).v, p).toBe(false);
    }
    const row = await one("select * from public.participation_policy");
    expect(row).toMatchObject({
      id: true,
      policy_version: null,
      payment_method: null,
      fee_rate_bp: null,
      fee_payer: null,
      payment_order: null,
      shortfall_action: null,
      decision_ref: null,
    });
    expect(await count("select count(*) n from public.participation_policy")).toBe(1);
    const second = await run(db, null, null, "insert into public.participation_policy (id) values (false)");
    expect(second.ok).toBe(false);
  });
});

describe("정책 미확정(빈 값)이면 신청을 받지 않는다", () => {
  it("정책 한 줄이 비어 있으면 POLICY_PENDING, 주문·감사 기록 0", async () => {
    const c = await newCampaign();
    const r = await apply(U.A, c, 1);
    expect(r).toMatchObject({ ok: false, code: "POLICY_PENDING", order: null });
    expect(await count("select count(*) n from public.orders where campaign_id = $1", [c])).toBe(0);
    expect(await count("select count(*) n from public.audit_events where action like 'participation.%'")).toBe(0);
  });

  it("정책 한 줄의 값이 하나라도 비면 POLICY_PENDING", async () => {
    await exec(db, FULL_POLICY);
    const c = await newCampaign();
    for (const col of ["policy_version", "payment_method", "fee_rate_bp", "fee_payer", "payment_order", "shortfall_action"]) {
      await exec(db, `update public.participation_policy set ${col} = null`);
      expect((await apply(U.A, c, 1, newKey(), col === "policy_version" ? null : "p1")).code, col).toBe("POLICY_PENDING");
      await exec(db, FULL_POLICY);
    }
    expect(await count("select count(*) n from public.orders where campaign_id = $1", [c])).toBe(0);
  });

  it.each([
    ["goal_basis", { goalBasis: null }],
    ["per_user_limit", { perUserLimit: null }],
    ["reservation_ttl", { ttlSec: null }],
    ["payment_deadline_at", { deadlineSec: null }],
  ] as const)("캠페인 %s가 비면 POLICY_PENDING", async (name, opts) => {
    const c = await newCampaign(opts);
    if (name === "payment_deadline_at") {
      // R3 트리거가 빈 입금 기한을 마감으로 채우므로, 함수의 방어 검사를 보려고 트리거를 잠시 끄고 비운다.
      await exec(db, `alter table public.campaigns disable trigger campaigns_payment_deadline_follow;
        update public.campaigns set payment_deadline_at = null where id = '${c}';
        alter table public.campaigns enable trigger campaigns_payment_deadline_follow;`);
    }
    expect((await apply(U.A, c, 1)).code).toBe("POLICY_PENDING");
  });

  it("구매자 수수료(> 0)는 계산이 없어 POLICY_PENDING, 0이면 받는다", async () => {
    const c = await newCampaign();
    await exec(db, "update public.participation_policy set fee_payer = 'buyer'");
    expect((await apply(U.A, c, 1)).code).toBe("POLICY_PENDING");
    await exec(db, "update public.participation_policy set fee_rate_bp = 0");
    expect((await apply(U.A, c, 1)).ok).toBe(true);
    await exec(db, FULL_POLICY);
  });

  it("회원이 동의한 정책 버전이 지금과 다르면 CONFLICT(지금 버전을 알려 줌)", async () => {
    const c = await newCampaign();
    const r = await apply(U.A, c, 1, newKey(), "p0");
    expect(r).toMatchObject({ ok: false, code: "CONFLICT", detail: { policy_version: "p1" } });
  });
});

describe("신청", () => {
  beforeAll(async () => {
    await exec(db, FULL_POLICY);
  });

  it("종이책: 금액 스냅샷(단가×수량+배송비), 만료 = 지금+예약 시간, version 1, 감사 1줄", async () => {
    const c = await newCampaign({ price: 15000, shipping: 3000, ttlSec: 3600 });
    const r = await apply(U.A, c, 2);
    expect(r).toMatchObject({ ok: true, code: null, replay: false });
    expect(r.order).toMatchObject({ campaign_id: c, quantity: 2, total_krw: 33000, order_status: "active", payment_status: "unpaid", version: 1 });
    const row = await one(
      `select subtotal_krw, shipping_fee_krw, discount_krw, book_format, policy_version, inventory_released_at,
              abs(extract(epoch from (expires_at - (created_at + interval '1 hour')))) < 1 ttl_ok
         from public.orders where id = $1`,
      [r.order!.id],
    );
    expect(row).toMatchObject({ subtotal_krw: 30000, shipping_fee_krw: 3000, discount_krw: 0, book_format: "print", policy_version: "p1", inventory_released_at: null, ttl_ok: true });
    expect(await count("select count(*) n from public.audit_events where action = 'participation.apply' and target_id = $1", [r.order!.id])).toBe(1);
  });

  it("전자책은 배송비 0", async () => {
    const c = await newCampaign({ book: bookEbook, price: 9000, shipping: 3000 });
    const r = await apply(U.A, c, 3);
    expect(r.order?.total_krw).toBe(27000);
  });

  it("예약 만료는 입금 기한을 넘지 않는다", async () => {
    const c = await newCampaign({ ttlSec: 10 * 86_400, deadlineSec: 3600 });
    const r = await apply(U.A, c, 1);
    const row = await one("select expires_at = (select payment_deadline_at from public.campaigns where id = $2) same from public.orders where id = $1", [r.order!.id, c]);
    expect(row.same).toBe(true);
  });

  it("회원 상태: 대기·정지·없는 사용자는 FORBIDDEN", async () => {
    const c = await newCampaign();
    for (const u of [U.PEND, U.SUSP, U.NONE]) expect((await apply(u, c, 1)).code, u).toBe("FORBIDDEN");
  });

  it.each([
    ["시작 전", { opensSec: 600 }],
    ["외부 펀딩", { channel: "external" }],
    ["승인 전", { review: "pending_review" }],
    ["모집 마감", { recruitment: "closed" }],
    ["모집 취소", { recruitment: "cancelled" }],
    ["신청 기간 끝", { opensSec: -7200, closesSec: -10 }],
    ["입금 기한 지남", { deadlineSec: -10 }],
    ["비공개 책", { book: "draft" }],
  ] as const)("%s → NOT_OPEN", async (_name, opts) => {
    const o: CampaignOpts = { ...opts } as CampaignOpts;
    if ((opts as { book?: string }).book === "draft") o.book = bookDraft;
    const c = await newCampaign(o);
    expect((await apply(U.A, c, 1)).code).toBe("NOT_OPEN");
  });

  it("없는 캠페인 → NOT_OPEN", async () => {
    expect((await apply(U.A, "00000000-0000-4000-8000-00000000ffff", 1)).code).toBe("NOT_OPEN");
  });

  it("입력 검사: 요청 번호 형식, 수량 0·음수", async () => {
    const c = await newCampaign();
    expect((await apply(U.A, c, 1, "short")).code).toBe("INVALID_INPUT");
    expect((await apply(U.A, c, 1, "bad key with space!!")).code).toBe("INVALID_INPUT");
    expect((await apply(U.A, c, 0)).code).toBe("INVALID_QUANTITY");
    expect((await apply(U.A, c, -1)).code).toBe("INVALID_QUANTITY");
  });

  it("금액 안전 상한(1억 원)을 넘으면 INVALID_AMOUNT", async () => {
    const c = await newCampaign({ price: 60_000_000, perUserLimit: 5 });
    expect((await apply(U.A, c, 2)).code).toBe("INVALID_AMOUNT");
  });

  it("T06 경계 시각: opens_at = 지금이면 받고, closes_at = 지금이면 받지 않는다", async () => {
    const c = await newCampaign();
    const at = async (col: "opens_at" | "closes_at") => {
      // 한 트랜잭션 안의 now()는 같다. 소유자로 시각을 지금으로 맞춘 뒤 service_role로 신청한다.
      await db.exec("begin");
      try {
        await db.query(
          col === "opens_at"
            ? "update public.campaigns set opens_at = now() where id = $1"
            : "update public.campaigns set opens_at = now() - interval '1 hour', closes_at = now() where id = $1",
          [c],
        );
        await db.exec("set local role service_role");
        const r = await db.query("select public.participation_apply($1, $2, 1, $3, 'p1') r", [U.B, c, newKey()]);
        return r.rows[0]!.r as Res;
      } finally {
        await db.exec("rollback");
      }
    };
    expect((await at("opens_at")).ok).toBe(true);
    expect((await at("closes_at")).code).toBe("NOT_OPEN");
  });
});

describe("멱등(같은 요청 번호)", () => {
  it("같은 번호 + 같은 입력 = 처음 주문을 되돌려 줌, 주문·감사 1개", async () => {
    const c = await newCampaign();
    const key = newKey();
    const first = await apply(U.A, c, 2, key);
    const again = await apply(U.A, c, 2, key);
    expect(again).toMatchObject({ ok: true, replay: true });
    expect(again.order?.id).toBe(first.order?.id);
    expect(await count("select count(*) n from public.orders where campaign_id = $1", [c])).toBe(1);
    expect(await count("select count(*) n from public.audit_events where action = 'participation.apply' and target_id = $1", [first.order!.id])).toBe(1);
  });

  it("같은 번호 + 다른 수량·다른 캠페인 = CONFLICT", async () => {
    const c1 = await newCampaign();
    const c2 = await newCampaign();
    const key = newKey();
    expect((await apply(U.A, c1, 1, key)).ok).toBe(true);
    expect((await apply(U.A, c1, 2, key)).code).toBe("CONFLICT");
    expect((await apply(U.A, c2, 1, key)).code).toBe("CONFLICT");
    expect(await count("select count(*) n from public.orders where campaign_id = $1", [c2])).toBe(0);
  });

  it("번호는 사용자마다 따로: 다른 회원이 같은 번호를 써도 각자 신청", async () => {
    const c = await newCampaign();
    const key = newKey();
    expect((await apply(U.A, c, 1, key)).replay).toBe(false);
    expect((await apply(U.B, c, 1, key)).replay).toBe(false);
    expect(await count("select count(*) n from public.orders where campaign_id = $1", [c])).toBe(2);
  });
});

describe("수량: 1인 상한·재고", () => {
  it("1인 상한 3: 2개 뒤 2개는 거절, 1개는 받음", async () => {
    const c = await newCampaign({ perUserLimit: 3 });
    expect((await apply(U.A, c, 2)).ok).toBe(true);
    const over = await apply(U.A, c, 2);
    expect(over).toMatchObject({ code: "INVALID_QUANTITY", detail: { per_user_limit: 3, user_active_qty: 2 } });
    expect((await apply(U.A, c, 1)).ok).toBe(true);
    expect((await apply(U.B, c, 3)).ok).toBe(true);
  });

  it("T05: 남은 10개에 1개씩 20건 → 정확히 10건만 성공, 나머지 SOLD_OUT, 남은 수량 0", async () => {
    const c = await newCampaign({ maxQty: 10, minGoal: 5, perUserLimit: 20 });
    const results: Res[] = [];
    for (let i = 0; i < 20; i++) results.push(await apply(i % 2 ? U.A : U.B, c, 1));
    expect(results.filter((r) => r.ok)).toHaveLength(10);
    expect(results.filter((r) => r.code === "SOLD_OUT")).toHaveLength(10);
    expect(await count("select coalesce(sum(quantity), 0) n from public.orders where campaign_id = $1", [c])).toBe(10);
    expect(await summary(c)).toMatchObject({ applied_qty: 10, remaining: 0, max_qty: 10 });
  });

  it("남은 수량보다 많이 신청하면 남은 개수를 알려 준다", async () => {
    const c = await newCampaign({ maxQty: 4, minGoal: 1, perUserLimit: 10 });
    expect((await apply(U.A, c, 3)).ok).toBe(true);
    const r = await apply(U.B, c, 2);
    expect(r).toMatchObject({ code: "SOLD_OUT", message: "남은 수량은 1권입니다." /* R3(20261209210000)에서 단위 권 */, detail: { remaining: 1 } });
  });

  it("최대 수량 없음(null)이면 재고 제한 없이 1인 상한만", async () => {
    const c = await newCampaign({ maxQty: null, minGoal: null, perUserLimit: 50 });
    expect((await apply(U.A, c, 50)).ok).toBe(true);
    expect(await summary(c)).toMatchObject({ remaining: null, max_qty: null, goal: null });
  });
});

describe("취소(T07)", () => {
  it("미입금 취소: cancelled, 재고 복원 1회, 다시 보내면 같은 결과(감사 1줄)", async () => {
    const c = await newCampaign({ maxQty: 2, minGoal: 1, perUserLimit: 2 });
    const a = await apply(U.A, c, 2);
    expect((await apply(U.B, c, 1)).code).toBe("SOLD_OUT");
    const r = await cancel(U.A, a.order!.id, 1, "  일정이 바뀌었어요  ");
    expect(r).toMatchObject({ ok: true, replay: false, order: { order_status: "cancelled", version: 2 } });
    const row = await one("select inventory_released_at is not null released from public.orders where id = $1", [a.order!.id]);
    expect(row.released).toBe(true);
    expect((await apply(U.B, c, 2)).ok).toBe(true);

    const retry = await cancel(U.A, a.order!.id, 1);
    expect(retry).toMatchObject({ ok: true, replay: true, order: { order_status: "cancelled", version: 2 } });
    expect(await count("select count(*) n from public.audit_events where action = 'participation.cancel' and target_id = $1", [a.order!.id])).toBe(1);
    const audit = await one("select reason from public.audit_events where action = 'participation.cancel' and target_id = $1", [a.order!.id]);
    expect(audit.reason).toBe("일정이 바뀌었어요");
  });

  it("화면이 본 version이 지금과 다르면 CONFLICT, 바뀌지 않음", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    const r = await cancel(U.A, a.order!.id, 7);
    expect(r).toMatchObject({ ok: false, code: "CONFLICT", order: { order_status: "active", version: 1 } });
  });

  it("남의 주문·없는 주문은 FORBIDDEN(있는지 알리지 않음)", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    expect((await cancel(U.B, a.order!.id, 1)).code).toBe("FORBIDDEN");
    expect((await cancel(U.B, "00000000-0000-4000-8000-00000000eeee", 1)).code).toBe("FORBIDDEN");
    expect((await one("select order_status from public.orders where id = $1", [a.order!.id])).order_status).toBe("active");
  });

  it("입금 확인 요청(reported) 뒤 취소는 취소 요청으로, 재고는 그대로 점유", async () => {
    const c = await newCampaign({ maxQty: 3, minGoal: 1 });
    const a = await apply(U.A, c, 3);
    await exec(db, "update public.orders set payment_status = 'reported' where id = $1", [a.order!.id]);
    const r = await cancel(U.A, a.order!.id, 2);
    expect(r).toMatchObject({ ok: true, order: { order_status: "cancellation_requested", payment_status: "reported", version: 3 } });
    expect((await one("select inventory_released_at from public.orders where id = $1", [a.order!.id])).inventory_released_at).toBeNull();
    expect(await summary(c)).toMatchObject({ remaining: 0 });
    expect((await cancel(U.A, a.order!.id, 3)).replay).toBe(true);
    expect(await count("select count(*) n from public.audit_events where action = 'participation.cancel_request' and target_id = $1", [a.order!.id])).toBe(1);
  });

  it("만료된 주문은 취소할 수 없다(INVALID_TRANSITION)", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    await exec(db, "update public.orders set expires_at = now() - interval '1 second' where id = $1", [a.order!.id]);
    await svc("select public.participation_expire_due()");
    expect((await cancel(U.A, a.order!.id, 3)).code).toBe("INVALID_TRANSITION");
  });

  it("취소 사유 500자 넘으면 INVALID_INPUT", async () => {
    const c = await newCampaign();
    const a = await apply(U.A, c, 1);
    expect((await cancel(U.A, a.order!.id, 1, "가".repeat(501))).code).toBe("INVALID_INPUT");
  });
});

describe("예약 만료 배치", () => {
  it("미입금 + 만료 시각 지난 진행 주문만 만료, 재고 복원 1회, 두 번째 실행은 0건", async () => {
    const c = await newCampaign({ maxQty: 5, minGoal: 1, perUserLimit: 5 });
    const due = await apply(U.A, c, 2);
    const reported = await apply(U.A, c, 1);
    const fresh = await apply(U.B, c, 1);
    await exec(db, "update public.orders set expires_at = now() - interval '1 second' where id = any($1)", [[due.order!.id, reported.order!.id]]);
    await exec(db, "update public.orders set payment_status = 'reported' where id = $1", [reported.order!.id]);

    const first = (await svc("select public.participation_expire_due() r")).r as { ok: boolean; expired: number };
    expect(first.ok).toBe(true);
    expect(first.expired).toBeGreaterThanOrEqual(1);
    const st = async (id: string) => one("select order_status, inventory_released_at is not null released from public.orders where id = $1", [id]);
    expect(await st(due.order!.id)).toEqual({ order_status: "expired", released: true });
    expect(await st(reported.order!.id)).toEqual({ order_status: "active", released: false });
    expect(await st(fresh.order!.id)).toEqual({ order_status: "active", released: false });
    expect(await count("select count(*) n from public.audit_events where action = 'participation.expire' and target_id = $1", [due.order!.id])).toBe(1);

    const second = (await svc("select public.participation_expire_due() r")).r as { expired: number };
    expect(second.expired).toBe(0);
    expect(await summary(c)).toMatchObject({ applied_qty: 2, remaining: 3 });
  });
});

describe("수량 요약", () => {
  it("목표 기준 verified: 입금 확인 수량만 센다", async () => {
    const c = await newCampaign({ maxQty: 10, minGoal: 3, goalBasis: "verified", perUserLimit: 10 });
    const a = await apply(U.A, c, 2);
    await apply(U.B, c, 2);
    await exec(db, "update public.orders set payment_status = 'verified' where id = $1", [a.order!.id]);
    expect(await summary(c)).toMatchObject({
      applied_qty: 4,
      verified_qty: 2,
      remaining: 6,
      goal: { basis: "verified", counted_qty: 2, min_goal_qty: 3, remaining_to_goal: 1, reached: false },
    });
  });

  it("R4: 목표 기준 applied는 저장할 수 없다(결정 4, 입금 확인 수량만)", async () => {
    const r = await run(db, null, null, "update public.campaigns set goal_basis = 'applied' where id = $1", [await newCampaign()]);
    expect(r.code).toBe("23514");
  });

  it("목표 기준이 비어 있으면 목표 진행을 계산하지 않는다", async () => {
    const c = await newCampaign({ goalBasis: null });
    expect(await summary(c)).toMatchObject({ goal: null });
  });
});

describe("R2 만료 시각 지난 예약을 신청 때 먼저 정리", () => {
  beforeAll(async () => {
    await exec(db, FULL_POLICY);
  });

  const expireAt = (id: string, sqlTime: string) =>
    exec(db, `update public.orders set expires_at = ${sqlTime} where id = $1`, [id]);
  const state = (id: string) =>
    one("select order_status, inventory_released_at is not null released from public.orders where id = $1", [id]);

  it("배치 전이라도 다른 회원 신청이 SOLD_OUT 되지 않고, 묵은 예약은 expired·재고 복원·감사 1줄", async () => {
    const c = await newCampaign({ maxQty: 2, minGoal: 1, perUserLimit: 2 });
    const a = await apply(U.A, c, 2);
    await expireAt(a.order!.id, "now() - interval '1 second'");
    const b = await apply(U.B, c, 2);
    expect(b.ok).toBe(true);
    expect(await state(a.order!.id)).toEqual({ order_status: "expired", released: true });
    expect(await count("select count(*) n from public.audit_events where action = 'participation.expire' and target_id = $1", [a.order!.id])).toBe(1);
    expect(await summary(c)).toMatchObject({ applied_qty: 2, remaining: 0 });
    // 배치가 뒤늦게 돌아도 두 번 정리하지 않는다.
    await svc("select public.participation_expire_due()");
    expect(await count("select count(*) n from public.audit_events where action = 'participation.expire' and target_id = $1", [a.order!.id])).toBe(1);
  });

  it("1인 상한도 묵은 예약을 빼고 센다(정리 뒤 같은 회원이 다시 신청)", async () => {
    const c = await newCampaign({ maxQty: 10, minGoal: 1, perUserLimit: 2 });
    const a = await apply(U.A, c, 2);
    await expireAt(a.order!.id, "now() - interval '1 second'");
    expect((await apply(U.A, c, 2)).ok).toBe(true);
  });

  it("경계 시각: expires_at = 지금이면 정리되고, 지금 + 1초면 그대로 재고를 잡는다", async () => {
    const at = async (offset: "0" | "1") => {
      const c = await newCampaign({ maxQty: 1, minGoal: 1, perUserLimit: 1 });
      const a = await apply(U.A, c, 1);
      await db.exec("begin");
      try {
        // 한 트랜잭션 안의 now()는 같다. 소유자로 만료 시각을 맞춘 뒤 service_role로 신청한다.
        await db.query("update public.orders set expires_at = now() + make_interval(secs => $2::int) where id = $1", [a.order!.id, Number(offset)]);
        await db.exec("set local role service_role");
        const r = (await db.query("select public.participation_apply($1, $2, 1, $3, 'p1') r", [U.B, c, newKey()])).rows[0]!.r as Res;
        await db.exec("reset role");
        const st = (await db.query("select order_status from public.orders where id = $1", [a.order!.id])).rows[0]!.order_status;
        return { code: r.code, ok: r.ok, a: st };
      } finally {
        await db.exec("rollback");
      }
    };
    expect(await at("0")).toEqual({ ok: true, code: null, a: "expired" });
    expect(await at("1")).toEqual({ ok: false, code: "SOLD_OUT", a: "active" });
  });

  it("입금 확인 요청(reported) 건은 만료 시각이 지나도 정리하지 않는다(재고 계속 점유)", async () => {
    const c = await newCampaign({ maxQty: 1, minGoal: 1, perUserLimit: 1 });
    const a = await apply(U.A, c, 1);
    await exec(db, "update public.orders set payment_status = 'reported', expires_at = now() - interval '1 second' where id = $1", [a.order!.id]);
    expect((await apply(U.B, c, 1)).code).toBe("SOLD_OUT");
    expect(await state(a.order!.id)).toEqual({ order_status: "active", released: false });
  });

  it("다른 캠페인의 묵은 예약은 건드리지 않는다(잠근 캠페인만 정리)", async () => {
    const c1 = await newCampaign();
    const c2 = await newCampaign();
    const a = await apply(U.A, c1, 1);
    await expireAt(a.order!.id, "now() - interval '1 second'");
    expect((await apply(U.B, c2, 1)).ok).toBe(true);
    expect(await state(a.order!.id)).toEqual({ order_status: "active", released: false });
  });

  it("신청이 거절돼도(모집 마감) 잠근 캠페인의 정리는 남는다", async () => {
    const c = await newCampaign({ maxQty: 5, minGoal: 1 });
    const a = await apply(U.A, c, 1);
    await expireAt(a.order!.id, "now() - interval '1 second'");
    await exec(db, "update public.campaigns set recruitment_status = 'closed' where id = $1", [c]);
    expect((await apply(U.B, c, 1)).code).toBe("NOT_OPEN");
    expect(await state(a.order!.id)).toEqual({ order_status: "expired", released: true });
  });
});
