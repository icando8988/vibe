/**
 * BE-BOOKS-PUBLIC-READ 배선(server-only). 서버 컴포넌트·라우트가 부른다.
 *
 * - 책·캠페인: 로그인 없는 공개 연결(publishable key, 세션 없음)로 읽어 공개 읽기 정책(RLS)이 그대로 거른다.
 *   회원 세션 연결을 쓰지 않는다(관리자 세션이면 초안까지 보이는 관리자 읽기 정책이 섞이기 때문).
 * - 수량·회원 주문·실거래 확인: 이미 있는 service_role 함수만 부른다(새 service_role 표 읽기 없음).
 * - viewerId는 부르는 쪽이 getViewer로 확인한 세션 회원 번호. 화면 입력을 쓰지 않는다.
 */
import "server-only";
import { createClient } from "@supabase/supabase-js";
import { supabaseConfigFromEnv } from "@/lib/supabase/config";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import { participationDeps } from "@/server/participations/service";
import {
  getPublicBook as getCore,
  listPublicBooks as listCore,
  parseBookRow,
  parseCampaignRow,
  parseCounts,
  parseHeldQty,
  type BookRow,
  type CampaignRow,
  type PublicBookOutcome,
  type PublicBooksDeps,
  type PublicBooksOutcome,
} from "./public-core";

const BOOK_COLUMNS = "id, slug, title, format, description";
const CAMPAIGN_COLUMNS =
  "id, book_id, channel, external_url, recruitment_status, opens_at, closes_at, payment_deadline_at, unit_price_krw, shipping_fee_krw, min_goal_qty, max_qty, per_user_limit";

function publicClient() {
  const cfg = supabaseConfigFromEnv();
  if (!cfg) throw new Error("not configured");
  return createClient(cfg.url, cfg.publishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

function serviceClient() {
  const c = createSupabaseServiceClient();
  if (!c) throw new Error("not configured");
  return c;
}

function allOrThrow<T>(rows: unknown, parse: (v: unknown) => T | null): T[] {
  if (!Array.isArray(rows)) throw new Error("bad rows");
  return rows.map((r) => {
    const p = parse(r);
    if (!p) throw new Error("bad row");
    return p;
  });
}

export const publicBooksDeps: PublicBooksDeps = {
  readBooks: async ({ slug, limit }) => {
    let q = publicClient().from("books").select(BOOK_COLUMNS).order("created_at", { ascending: false }).order("id").limit(limit);
    if (slug) q = q.eq("slug", slug);
    const { data, error } = await q;
    if (error) throw new Error("books read failed");
    return allOrThrow<BookRow>(data, parseBookRow);
  },
  readCampaigns: async (bookIds) => {
    if (bookIds.length === 0) return [];
    const { data, error } = await publicClient().from("campaigns").select(CAMPAIGN_COLUMNS).in("book_id", bookIds);
    if (error) throw new Error("campaigns read failed");
    return allOrThrow<CampaignRow>(data, parseCampaignRow);
  },
  counts: async (campaignId) => {
    const { data, error } = await serviceClient().rpc("participation_campaign_summary", { p_campaign_id: campaignId });
    const parsed = error ? null : parseCounts(data);
    if (!parsed) throw new Error("summary failed");
    return parsed;
  },
  heldQty: async (userId, campaignId) => {
    const { data, error } = await serviceClient().rpc("participation_member_held_qty", { p_user_id: userId, p_campaign_id: campaignId });
    const parsed = error ? null : parseHeldQty(data);
    if (parsed === null) throw new Error("held qty failed");
    return parsed;
  },
  transactionsLive: async () => {
    if (!participationDeps.enabled) return false;
    const client = participationDeps.getClient();
    if (!client || !participationDeps.liveCheck) return false;
    try {
      return await participationDeps.liveCheck(client);
    } catch {
      return false;
    }
  },
};

/** /books/[slug]: 공개 책 한 권 + 공개 캠페인. 비공개·초안·없는 책은 모두 not_found(화면은 404). */
export function getPublicBook(input: { slug: string; viewerId?: string | null }): Promise<PublicBookOutcome> {
  return getCore(publicBooksDeps, input);
}

/** /books: 공개 책 목록(같은 모양, 최신순 최대 50권). */
export function listPublicBooks(input: { viewerId?: string | null } = {}): Promise<PublicBooksOutcome> {
  return listCore(publicBooksDeps, input);
}

export type { PublicBook, PublicBookOutcome, PublicBooksOutcome, PublicCampaign } from "./public-core";
