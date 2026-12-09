/**
 * BE-BOOKS-PUBLIC-READ: 회원 책 화면(/books, /books/[slug])용 공개 읽기(순수 로직).
 *
 * - 책·캠페인은 "공개 읽기 정책(RLS)" 그대로 거른 결과만 받는다(배선이 로그인 없는 공개 연결로 읽음).
 *   비공개·초안·보관 책, 승인 안 된 캠페인은 처음부터 안 보인다. 없는 책과 비공개 책은 같은 not_found.
 * - 남은 수량·입금 확인 수량은 service_role 전용 요약 함수(participation_campaign_summary)를 서버에서만 불러 두 칸만 옮긴다.
 *   신청 수량 합계·목표 진행 같은 다른 칸은 내보내지 않는다.
 * - 내가 잡은 수량: 캠페인마다 service_role 함수(participation_member_held_qty)가 신청 규칙과 같은 상태
 *   (진행·취소 요청·완료)의 수량을 센다(회원 목록 200건 한도와 무관). 화면 안내용이며, 실제 상한 검사는 신청 때 DB가 다시 한다.
 * - 다른 회원 정보·내부 칸(owner_id, reservation_ttl, review_status 등)은 응답에 없다.
 */

/** 신청 규칙(participation_apply)이 1인 상한·재고로 세는 주문 상태. SQL과 같은지 시험이 확인한다. */
export const QTY_HOLDING_ORDER_STATUSES = ["active", "cancellation_requested", "completed"] as const;

export const BOOK_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const BOOK_SLUG_MAX = 100;
export const PUBLIC_BOOKS_MAX = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BookRow = { id: string; slug: string; title: string; format: "ebook" | "print"; description: string | null };
export type CampaignRow = {
  id: string;
  book_id: string;
  channel: "direct" | "external";
  external_url: string | null;
  recruitment_status: "scheduled" | "open" | "closed" | "cancelled";
  opens_at: string | null;
  closes_at: string | null;
  payment_deadline_at: string | null;
  unit_price_krw: number | null;
  shipping_fee_krw: number;
  min_goal_qty: number | null;
  max_qty: number | null;
  per_user_limit: number | null;
};
export type CampaignCounts = { verified_qty: number; remaining_qty: number | null };

export type PublicCampaign = {
  id: string;
  channel: "direct" | "external";
  /** 외부 펀딩일 때만(https). 이 사이트에서 신청하지 않는다. */
  external_url: string | null;
  recruitment_status: CampaignRow["recruitment_status"];
  opens_at: string | null;
  closes_at: string | null;
  payment_deadline_at: string | null;
  unit_price_krw: number | null;
  /** 전자책은 신청 금액 계산에서 0(신청 규칙과 같음). 여기 값은 캠페인 설정값 그대로. */
  shipping_fee_krw: number;
  min_goal_qty: number | null;
  /** null = 무제한(남은 수량 표시 안 함) */
  max_qty: number | null;
  per_user_limit: number | null;
  verified_qty: number;
  /** max_qty가 null이면 null */
  remaining_qty: number | null;
  /** 로그인 회원이 이 캠페인에서 이미 잡은 수량. 비로그인이면 null. */
  my_held_qty: number | null;
};
export type PublicBook = {
  slug: string;
  title: string;
  description: string | null;
  format: "ebook" | "print";
  /** 책 표에 표지 칸이 아직 없다. 생기면 채운다. */
  cover_url: null;
  campaigns: PublicCampaign[];
};

export type PublicBookOutcome = { status: "ok"; book: PublicBook; transactions_live: boolean } | { status: "not_found" } | { status: "unavailable" };
export type PublicBooksOutcome = { status: "ok"; books: PublicBook[]; transactions_live: boolean } | { status: "unavailable" };

export type PublicBooksDeps = {
  /** 공개 읽기 정책 그대로(로그인 없는 연결). slug 주면 그 책만, 없으면 최신순 limit개. 실패면 throw. */
  readBooks: (q: { slug?: string; limit: number }) => Promise<BookRow[]>;
  /** 공개 읽기 정책 그대로. 실패면 throw. */
  readCampaigns: (bookIds: string[]) => Promise<CampaignRow[]>;
  /** service_role 요약 함수. 실패면 throw. */
  counts: (campaignId: string) => Promise<CampaignCounts>;
  /** 회원 본인이 그 캠페인에 잡은 수량(service_role 함수 participation_member_held_qty). 실패면 throw. */
  heldQty: (userId: string, campaignId: string) => Promise<number>;
  /** 실거래 켜짐(환경 변수 on 그리고 DB 즉시 끄기 스위치 on). 확인 실패면 false. */
  transactionsLive: () => Promise<boolean>;
};

export function isBookSlug(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= BOOK_SLUG_MAX && BOOK_SLUG.test(v);
}

const byOpens = (a: CampaignRow, b: CampaignRow) => (a.opens_at ?? "").localeCompare(b.opens_at ?? "") || a.id.localeCompare(b.id);

async function assemble(deps: PublicBooksDeps, books: BookRow[], viewerId: string | null): Promise<PublicBook[]> {
  if (books.length === 0) return [];
  const campaigns = (await deps.readCampaigns(books.map((b) => b.id))).slice().sort(byOpens);
  const counts = new Map<string, CampaignCounts>();
  await Promise.all(
    campaigns.map(async (c) => {
      counts.set(c.id, await deps.counts(c.id));
    }),
  );
  const held = viewerId ? new Map<string, number>() : null;
  if (viewerId && held) {
    await Promise.all(
      campaigns.map(async (c) => {
        held.set(c.id, await deps.heldQty(viewerId, c.id));
      }),
    );
  }
  return books.map((b) => ({
    slug: b.slug,
    title: b.title,
    description: b.description,
    format: b.format,
    cover_url: null,
    campaigns: campaigns
      .filter((c) => c.book_id === b.id)
      .map((c) => {
        const n = counts.get(c.id)!;
        return {
          id: c.id,
          channel: c.channel,
          external_url: c.channel === "external" ? c.external_url : null,
          recruitment_status: c.recruitment_status,
          opens_at: c.opens_at,
          closes_at: c.closes_at,
          payment_deadline_at: c.payment_deadline_at,
          unit_price_krw: c.unit_price_krw,
          shipping_fee_krw: c.shipping_fee_krw,
          min_goal_qty: c.min_goal_qty,
          max_qty: c.max_qty,
          per_user_limit: c.per_user_limit,
          verified_qty: n.verified_qty,
          remaining_qty: c.max_qty === null ? null : n.remaining_qty,
          my_held_qty: held ? (held.get(c.id) ?? 0) : null,
        };
      }),
  }));
}

const viewer = (v: string | null | undefined) => (typeof v === "string" && UUID.test(v) ? v : null);

/** 책 한 권. viewerId는 부르는 쪽이 세션(getViewer)으로 확인한 회원 번호(없으면 null). */
export async function getPublicBook(deps: PublicBooksDeps, input: { slug: string; viewerId?: string | null }): Promise<PublicBookOutcome> {
  if (!isBookSlug(input.slug)) return { status: "not_found" };
  try {
    const rows = await deps.readBooks({ slug: input.slug, limit: 1 });
    const row = rows.find((r) => r.slug === input.slug);
    if (!row) return { status: "not_found" };
    const [book] = await assemble(deps, [row], viewer(input.viewerId));
    return { status: "ok", book: book!, transactions_live: await deps.transactionsLive() };
  } catch {
    return { status: "unavailable" };
  }
}

/** 공개 책 목록(/books 카드). 최신순 최대 50권. */
export async function listPublicBooks(deps: PublicBooksDeps, input: { viewerId?: string | null } = {}): Promise<PublicBooksOutcome> {
  try {
    const rows = (await deps.readBooks({ limit: PUBLIC_BOOKS_MAX })).slice(0, PUBLIC_BOOKS_MAX);
    const books = await assemble(deps, rows, viewer(input.viewerId));
    return { status: "ok", books, transactions_live: await deps.transactionsLive() };
  } catch {
    return { status: "unavailable" };
  }
}

// ---------------------------------------------------------------- 받은 값 검사(배선에서 씀)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const intOrNull = (v: unknown) => (v === null ? null : Number.isSafeInteger(v) ? (v as number) : undefined);
const strOrNull = (v: unknown) => (v === null ? null : typeof v === "string" ? v : undefined);

export function parseBookRow(v: unknown): BookRow | null {
  if (!isObj(v) || typeof v.id !== "string" || !isBookSlug(v.slug) || typeof v.title !== "string") return null;
  if (v.format !== "ebook" && v.format !== "print") return null;
  const description = strOrNull(v.description ?? null);
  if (description === undefined) return null;
  return { id: v.id, slug: v.slug, title: v.title, format: v.format, description };
}

export function parseCampaignRow(v: unknown): CampaignRow | null {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.book_id !== "string") return null;
  if (v.channel !== "direct" && v.channel !== "external") return null;
  if (!["scheduled", "open", "closed", "cancelled"].includes(v.recruitment_status as string)) return null;
  const r = {
    external_url: strOrNull(v.external_url ?? null),
    opens_at: strOrNull(v.opens_at ?? null),
    closes_at: strOrNull(v.closes_at ?? null),
    payment_deadline_at: strOrNull(v.payment_deadline_at ?? null),
    unit_price_krw: intOrNull(v.unit_price_krw ?? null),
    min_goal_qty: intOrNull(v.min_goal_qty ?? null),
    max_qty: intOrNull(v.max_qty ?? null),
    per_user_limit: intOrNull(v.per_user_limit ?? null),
  };
  if (Object.values(r).some((x) => x === undefined) || !Number.isSafeInteger(v.shipping_fee_krw)) return null;
  return {
    id: v.id,
    book_id: v.book_id,
    channel: v.channel,
    recruitment_status: v.recruitment_status as CampaignRow["recruitment_status"],
    shipping_fee_krw: v.shipping_fee_krw as number,
    ...(r as Omit<CampaignRow, "id" | "book_id" | "channel" | "recruitment_status" | "shipping_fee_krw">),
  };
}

/** participation_campaign_summary 결과 → 두 칸만. 모양이 다르면 null. */
export function parseCounts(v: unknown): CampaignCounts | null {
  if (!isObj(v) || v.ok !== true || !Number.isSafeInteger(v.verified_qty)) return null;
  const remaining = intOrNull(v.remaining ?? null);
  if (remaining === undefined) return null;
  return { verified_qty: v.verified_qty as number, remaining_qty: remaining };
}

/** participation_member_held_qty 결과 → 0 이상 정수. 모양이 다르면 null(PGlite·PostgREST가 문자열로 줄 수 있어 숫자 글자도 받음). */
export function parseHeldQty(v: unknown): number | null {
  const n = typeof v === "string" && /^[0-9]{1,9}$/.test(v) ? Number(v) : v;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
}
