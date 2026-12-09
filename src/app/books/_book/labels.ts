/**
 * 책 한 권 화면 참여 칸 판단(FRONT-MEMBER-PARTICIPATION, 순수 함수). 근거: Design 시안 01 2절 상태표 + 02 낮은 것.
 * 값은 Backend 공개 읽기(getPublicBook, BE-BOOKS-PUBLIC-READ) 그대로. 화면 계산(남은 신청 가능 수량·합계)은 안내용이고
 * 최종 판단은 신청 때 DB 함수가 다시 한다(거절 문장은 그대로 보임).
 */
import { PARTICIPATION_POLICY } from "@/lib/domain/participation-policy";
import type { PublicBook, PublicCampaign } from "@/server/books/public-service";
import { kstDateTime, won } from "@/app/me/_participation/labels";

export type Viewer = "anonymous" | "not_approved" | "member";

export type JoinState =
  | { kind: "none" }
  | { kind: "external"; url: string | null }
  | { kind: "shortfall" }
  | { kind: "not_open"; opensAt: string | null }
  | { kind: "ended" }
  | { kind: "off" }
  | { kind: "no_price" }
  | { kind: "login" }
  | { kind: "not_approved" }
  | { kind: "limit"; limit: number; held: number }
  | { kind: "sold_out" }
  | { kind: "apply"; maxQty: number; held: number; unit: number; shipping: number };

/** 보여 줄 캠페인: 모집 중 → 모집 전 → 가장 최근(목록은 opens_at 오름차순) */
export function pickCampaign(book: PublicBook): PublicCampaign | null {
  const cs = book.campaigns;
  return cs.find((c) => c.recruitment_status === "open") ?? cs.find((c) => c.recruitment_status === "scheduled") ?? cs.at(-1) ?? null;
}

const past = (iso: string | null, now: number) => iso !== null && Date.parse(iso) <= now;
const future = (iso: string | null, now: number) => iso !== null && Date.parse(iso) > now;

export const perUserLimit = (c: PublicCampaign) => c.per_user_limit ?? PARTICIPATION_POLICY.perUserLimitDefault;
/** 전자책은 신청 금액에서 배송비 0(Backend 계약) */
export const shippingFor = (book: PublicBook, c: PublicCampaign) => (book.format === "ebook" ? 0 : c.shipping_fee_krw);

export function joinState(book: PublicBook, c: PublicCampaign | null, ctx: { live: boolean; viewer: Viewer; now: number }): JoinState {
  if (!c) return { kind: "none" };
  // 외부 판매처 주소는 https만 링크로(그 밖의 형식은 주소 없음으로 봄)
  if (c.channel === "external") return { kind: "external", url: c.external_url && /^https:\/\/[^\s]+$/i.test(c.external_url) ? c.external_url : null };
  if (c.recruitment_status === "cancelled") return { kind: "shortfall" };
  if (c.recruitment_status === "scheduled" || future(c.opens_at, ctx.now)) return { kind: "not_open", opensAt: c.opens_at };
  if (c.recruitment_status === "closed" || past(c.closes_at, ctx.now) || past(c.payment_deadline_at, ctx.now)) return { kind: "ended" };
  if (!ctx.live) return { kind: "off" };
  if (c.unit_price_krw === null) return { kind: "no_price" };
  if (ctx.viewer === "anonymous") return { kind: "login" };
  if (ctx.viewer === "not_approved") return { kind: "not_approved" };
  const limit = perUserLimit(c);
  const held = c.my_held_qty ?? 0;
  if (held >= limit) return { kind: "limit", limit, held };
  if (c.remaining_qty !== null && c.remaining_qty <= 0) return { kind: "sold_out" };
  const maxQty = Math.min(limit - held, c.remaining_qty ?? Number.POSITIVE_INFINITY);
  return { kind: "apply", maxQty, held, unit: c.unit_price_krw, shipping: shippingFor(book, c) };
}

/** 모집 정보 표(dt·dd) */
export function campaignFacts(book: PublicBook, c: PublicCampaign): [string, string][] {
  const open = kstDateTime(c.opens_at);
  const close = kstDateTime(c.closes_at);
  const deadline = kstDateTime(c.payment_deadline_at ?? c.closes_at);
  const rows: [string, string][] = [];
  if (open || close) rows.push(["모집 기간", open && close ? `${open} ~ ${close}` : close ? `${close}까지` : `${open}부터`]);
  if (deadline) rows.push(["입금 기한", c.payment_deadline_at === null || c.payment_deadline_at === c.closes_at ? `모집 마감과 같음(${deadline})` : `${deadline}까지`]);
  rows.push(["1인 최대", `${perUserLimit(c).toLocaleString("ko-KR")}권`]);
  const ship = shippingFor(book, c);
  rows.push(["배송비", book.format === "ebook" ? "없음(전자책)" : ship > 0 ? `신청 한 번에 ${won(ship)}` : "없음"]);
  return rows;
}

/** 목표 막대 값. 목표가 없으면 null */
export function goalOf(c: PublicCampaign): { goal: number; verified: number; percent: number } | null {
  if (c.min_goal_qty === null || c.min_goal_qty <= 0) return null;
  return { goal: c.min_goal_qty, verified: c.verified_qty, percent: Math.min(100, Math.floor((c.verified_qty / c.min_goal_qty) * 100)) };
}

/** 참여 규칙 6줄(정책 값 그대로). 전자책이면 배송비 말 뺌. */
export function rules(book: PublicBook): string[] {
  const h = PARTICIPATION_POLICY.reservationTtlHours;
  return [
    "돈은 신청 뒤 이 화면에 보이는 계좌로 직접 보내 주시면 운영자가 통장을 확인합니다. 카드 결제는 받지 않습니다.",
    `신청하면 수량이 먼저 잡힙니다. 신청 뒤 ${h}시간 안에 입금해 주세요. 모집 마감이 더 빠르면 마감 때까지입니다.`,
    "그 안에 입금하지 않으면 신청이 풀리고 수량은 다른 분께 돌아갑니다.",
    "목표는 입금이 확인된 수량으로 셉니다. 모집이 끝났을 때 목표에 못 미치면 입금하신 돈을 전액 돌려드립니다.",
    book.format === "ebook" ? "수수료는 판매자가 냅니다. 내실 돈은 책값뿐입니다." : "수수료는 판매자가 냅니다. 내실 돈은 책값과 배송비뿐입니다.",
    "수량을 바꾸려면 신청을 취소한 뒤 다시 신청해 주세요.",
  ];
}
