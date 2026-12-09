/**
 * BE-BOOKS-PUBLIC-READ: 회원 책 화면 공개 읽기를 실제 DB(PGlite)로.
 * - 배선과 같은 칸 목록을 로그인 없는 역할(anon)로 읽어 공개 정책·칸 권한이 그대로 거르는지
 * - service_role 요약·회원 목록 함수 결과를 파싱 함수가 받는지, 내가 잡은 수량이 신청 함수의 셈과 같은지
 * 고정 UUID는 시험용 가짜 식별자다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PARTICIPATION_POLICY as P } from "@/lib/domain/participation-policy";
import {
  getPublicBook,
  listPublicBooks,
  parseBookRow,
  parseCampaignRow,
  parseCounts,
  parseHeldQty,
  type PublicBooksDeps,
} from "@/server/books/public-core";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const U = {
  A: "00000000-0000-4000-8000-0000000b00a1",
  B: "00000000-0000-4000-8000-0000000b00b1",
} as const;
// 배선(public-service.ts)과 같은 칸 목록
const BOOK_COLUMNS = "id, slug, title, format, description";
const CAMPAIGN_COLUMNS =
  "id, book_id, channel, external_url, recruitment_status, opens_at, closes_at, payment_deadline_at, unit_price_krw, shipping_fee_krw, min_goal_qty, max_qty, per_user_limit";

let db: Db;
let keySeq = 0;
const newKey = () => `bk-key-${String(++keySeq).padStart(13, "0")}`;
const ids = { pubBook: "", draftBook: "", hiddenProjBook: "", open: "", draftCamp: "", hiddenCamp: "", external: "" };

type Res = { ok: boolean; code: string | null; detail: Record<string, unknown> | null; order: { id: string; version: number } | null };
async function svcRaw(fn: string, params: unknown[]): Promise<unknown> {
  const ph = params.map((_, i) => `$${i + 1}`).join(", ");
  await db.exec("begin");
  try {
    await db.exec("set local role service_role");
    const r = await db.query(`select public.${fn}(${ph}) r`, params);
    await db.exec("commit");
    return r.rows[0]!.r;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const svc = async (fn: string, params: unknown[]) => (await svcRaw(fn, params)) as Res;
const anon = async (sql: string, params: unknown[] = []) => (await run(db, "anon", null, sql, params)).rows as unknown[];

const deps = (live = false): PublicBooksDeps => ({
  readBooks: async ({ slug, limit }) => {
    const rows = slug
      ? await anon(`select ${BOOK_COLUMNS} from public.books where slug = $1 order by created_at desc, id limit $2`, [slug, limit])
      : await anon(`select ${BOOK_COLUMNS} from public.books order by created_at desc, id limit $1`, [limit]);
    return rows.map((r) => parseBookRow(r)!);
  },
  readCampaigns: async (bookIds) => {
    const rows = await anon(`select ${CAMPAIGN_COLUMNS} from public.campaigns where book_id = any($1::uuid[])`, [bookIds]);
    // PGlite는 bigint를 문자열로 줄 수 있어 PostgREST(JSON 숫자)처럼 숫자로 맞춘다
    return rows.map((r) => {
      const o = { ...(r as Record<string, unknown>) };
      for (const k of ["unit_price_krw", "shipping_fee_krw"]) if (typeof o[k] === "string") o[k] = Number(o[k]);
      for (const k of ["opens_at", "closes_at", "payment_deadline_at"]) if (o[k] instanceof Date) o[k] = (o[k] as Date).toISOString();
      return parseCampaignRow(o)!;
    });
  },
  counts: async (id) => parseCounts(await svcRaw("participation_campaign_summary", [id]))!,
  heldQty: async (u, c) => parseHeldQty(await svcRaw("participation_member_held_qty", [u, c]))!,
  transactionsLive: async () => live,
});

async function campaign(bookId: string, review: string, extra = ""): Promise<string> {
  const r = await db.query(
    `insert into public.campaigns (book_id, channel, unit_price_krw, shipping_fee_krw, max_qty, min_goal_qty, opens_at, closes_at,
       payment_deadline_at, review_status, recruitment_status ${extra ? ", owner_id" : ""})
     values ($1, 'direct', 15000, 3000, 100, 10, now() - interval '1 hour', now() + interval '10 days', now() + interval '9 days', $2, 'open' ${extra ? `, '${extra}'` : ""})
     returning id`,
    [bookId, review],
  );
  return String(r.rows[0]!.id);
}

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${U.A}', now()), ('${U.B}', now());
     update public.profiles set approval_status = 'active' where id in ('${U.A}', '${U.B}');`,
  );
  const pub = await db.query(`insert into public.projects (slug, title, publication_status) values ('bk', 'BK', 'published') returning id`);
  const hid = await db.query(`insert into public.projects (slug, title, publication_status) values ('bk-hidden', 'BKH', 'draft') returning id`);
  const book = async (proj: unknown, slug: string, status: string, format = "print") =>
    String(
      (await db.query(`insert into public.books (project_id, slug, title, format, description, publication_status) values ($1, $2, $3, $4, '소개', $5) returning id`, [proj, slug, `책 ${slug}`, format, status]))
        .rows[0]!.id,
    );
  ids.pubBook = await book(pub.rows[0]!.id, "wonder-print", "published");
  ids.draftBook = await book(pub.rows[0]!.id, "wonder-draft", "draft");
  ids.hiddenProjBook = await book(hid.rows[0]!.id, "wonder-hidden", "published");
  ids.open = await campaign(ids.pubBook, "approved", U.B); // owner_id(내부 칸)를 채워 응답에 안 나오는지 본다
  ids.draftCamp = await campaign(ids.pubBook, "draft");
  ids.hiddenCamp = await campaign(ids.hiddenProjBook, "approved");
  ids.external = String(
    (
      await db.query(
        `insert into public.campaigns (book_id, channel, external_url, review_status, recruitment_status) values ($1, 'external', 'https://funding.example.test/x', 'approved', 'scheduled') returning id`,
        [ids.pubBook],
      )
    ).rows[0]!.id,
  );
  // A: 2권 + 1권(취소) + 1권 → 잡은 수량 3, B: 1권 입금 확인
  const a1 = await svc("participation_apply", [U.A, ids.open, 2, newKey(), P.version]);
  const a2 = await svc("participation_apply", [U.A, ids.open, 1, newKey(), P.version]);
  await svc("participation_cancel", [U.A, a2.order!.id, a2.order!.version, "시험 취소"]);
  await svc("participation_apply", [U.A, ids.open, 1, newKey(), P.version]);
  const b1 = await svc("participation_apply", [U.B, ids.open, 1, newKey(), P.version]);
  expect(a1.ok && b1.ok).toBe(true);
  await exec(db, `update public.orders set payment_status = 'verified' where id = '${b1.order!.id}'`);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("공개 연결(anon)로 같은 칸 목록 읽기", () => {
  it("칸 권한 안이고, 공개 책·승인된 캠페인만 보인다", async () => {
    const books = await anon(`select ${BOOK_COLUMNS} from public.books order by slug`);
    expect(books.map((b) => (b as { slug: string }).slug)).toEqual(["wonder-print"]);
    const camps = (await anon(`select ${CAMPAIGN_COLUMNS} from public.campaigns`)).map((c) => (c as { id: string }).id).sort();
    expect(camps).toEqual([ids.open, ids.external].sort());
  });
  it("내부 칸(owner_id·reservation_ttl)은 anon이 읽을 수 없다(칸 목록에 넣으면 실패)", async () => {
    const r = await run(db, "anon", null, "select owner_id from public.campaigns");
    expect(r.code).toBe("42501");
  });
});

describe("처음부터 끝까지(getPublicBook·listPublicBooks)", () => {
  it("비로그인: 수량 두 칸만, 내 수량 null, 외부 펀딩 주소는 외부일 때만", async () => {
    const out = await getPublicBook(deps(), { slug: "wonder-print" });
    expect(out.status).toBe("ok");
    if (out.status !== "ok") return;
    expect(out.transactions_live).toBe(false);
    expect(out.book).toMatchObject({ slug: "wonder-print", title: "책 wonder-print", format: "print", description: "소개", cover_url: null });
    const open = out.book.campaigns.find((c) => c.id === ids.open)!;
    expect(open).toMatchObject({ channel: "direct", external_url: null, unit_price_krw: 15000, shipping_fee_krw: 3000, max_qty: 100, per_user_limit: 5, verified_qty: 1, remaining_qty: 96, my_held_qty: null });
    const ext = out.book.campaigns.find((c) => c.id === ids.external)!;
    expect(ext).toMatchObject({ channel: "external", external_url: "https://funding.example.test/x", max_qty: null, remaining_qty: null });
    expect(out.book.campaigns.map((c) => c.id)).not.toContain(ids.draftCamp);
    expect(JSON.stringify(out)).not.toMatch(/owner_id|reservation_ttl|review_status|applied_qty|user_id|book_id/);
  });
  it("로그인 회원: 내가 잡은 수량 = 신청 함수가 1인 상한 검사에 쓰는 수(취소 제외)", async () => {
    const out = await getPublicBook(deps(true), { slug: "wonder-print", viewerId: U.A });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.transactions_live).toBe(true);
    const held = out.book.campaigns.find((c) => c.id === ids.open)!.my_held_qty;
    expect(held).toBe(3);
    // 신청 함수의 거절 detail(user_active_qty)과 대조: 상한 5에서 3권 더 신청하면 거절되고 같은 수를 알려 준다
    const r = await svc("participation_apply", [U.A, ids.open, 3, newKey(), P.version]);
    expect(r.ok).toBe(false);
    expect(r.code).toBe("INVALID_QUANTITY");
    expect(r.detail).toMatchObject({ user_active_qty: held, per_user_limit: 5 });
    expect(parseHeldQty(await svcRaw("participation_member_held_qty", [U.B, ids.open]))).toBe(1);
  });
  it("초안 책·비공개 프로젝트 책·없는 책·틀린 slug는 모두 같은 not_found", async () => {
    for (const slug of ["wonder-draft", "wonder-hidden", "no-such-book", "Wonder_Print", ""]) {
      expect(await getPublicBook(deps(), { slug })).toEqual({ status: "not_found" });
    }
  });
  it("목록은 공개 책만 같은 모양으로", async () => {
    const out = await listPublicBooks(deps(), { viewerId: U.B });
    if (out.status !== "ok") throw new Error(out.status);
    expect(out.books.map((b) => b.slug)).toEqual(["wonder-print"]);
    expect(out.books[0]!.campaigns.find((c) => c.id === ids.open)!.my_held_qty).toBe(1);
  });
});
