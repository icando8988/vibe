/**
 * 참여·입금·환불 관리자 화면(FRONT-ADMIN-PARTICIPATION)의 표시 도우미. 순수 함수만 둔다(서버·DB를 부르지 않음).
 * - 상태 이름·딱지 색은 Design 시안 DESIGN-ADMIN-PARTICIPATION-PROTO-ON-6CA627F 2절 그대로.
 * - 단추가 보이는 조건은 시안이 아니라 서버 코드(20261209150000_participation_payment_refund.sql, R5) 기준
 *   (Claude-test 시안 검수 가·나·다, Claude-master msg_44bbcf76adcd). 반려 취소·늦게 온 돈은 서버가 계산한 칸(can_*)을 그대로 쓴다.
 * - 숫자(현황·칩·카드)는 화면에서 세지 않고 서버 값(listCampaigns·searchOrders·listOutbox)을 그대로 쓴다(R2, Claude-master msg_ea3a86e56cb5).
 * - 목록 모양은 DB 함수 detail 그대로 읽고, 모양이 다른 줄은 버린다(화면이 꾸며 보이지 않게).
 */
import { NOTIFICATION_KINDS, type NotificationStatus } from "@/lib/domain/notification-kinds";

export type Tone = "todo" | "ok" | "bad" | "off" | "plain";

const ORDER_LABEL: Record<string, [string, Tone]> = {
  active: ["진행 중", "plain"],
  cancellation_requested: ["취소 요청", "todo"],
  cancelled: ["취소됨", "off"],
  expired: ["기한 지남", "off"],
  completed: ["완료", "ok"],
};
const PAYMENT_LABEL: Record<string, [string, Tone]> = {
  unpaid: ["입금 전", "off"],
  reported: ["입금했다고 알림", "todo"],
  verified: ["입금 확인", "ok"],
  mismatch: ["금액 다름", "bad"],
};
const REFUND_LABEL: Record<string, [string, Tone]> = {
  requested: ["환불 접수", "todo"],
  processing: ["환불 진행 중", "todo"],
  completed: ["환불 끝", "ok"],
  rejected: ["환불 반려", "bad"],
};

export interface Badge { text: string; tone: Tone }

/** 신청 한 줄의 상태 딱지(신청·입금·환불 순서). 환불 none은 딱지 없음. 모르는 값은 원문 회색. */
export function orderBadges(o: Pick<AdminOrder, "orderStatus" | "paymentStatus" | "refundStatus">): Badge[] {
  const pick = (table: Record<string, [string, Tone]>, v: string): Badge => {
    const hit = table[v];
    return hit ? { text: hit[0], tone: hit[1] } : { text: v, tone: "off" };
  };
  const out = [pick(ORDER_LABEL, o.orderStatus), pick(PAYMENT_LABEL, o.paymentStatus)];
  if (o.refundStatus !== "none") out.push(pick(REFUND_LABEL, o.refundStatus));
  return out;
}

export interface AdminOrder {
  id: string;
  displayName: string | null;
  quantity: number;
  totalKrw: number;
  orderStatus: string;
  paymentStatus: string;
  refundStatus: string;
  fulfillmentStatus: string;
  expiresAt: string | null;
  createdAt: string | null;
  version: number;
  receivedKrw: number;
  memberNote: string | null;
  refund: { amountKrw: number; status: string } | null;
  /** searchOrders 칸(없으면 0·false): 받은 돈 - 완료 환불 */
  refundableKrw: number;
  /** searchOrders 칸: '반려 취소하고 다시 접수' 조건(reopenRefund가 받는 조건과 같음) */
  canReopenRefund: boolean;
  /** searchOrders 칸: '환불 뒤 늦게 온 돈 기록' 조건(recordLatePayment가 받는 조건과 같음) */
  canRecordLatePayment: boolean;
  /** BE-ADMIN-LIST-COLUMNS 뒤 칸: 회원이 환불 계좌를 적었는지. 칸이 없으면 null(모름) */
  refundAccountSubmitted: boolean | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : null);
const int = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) ? v : null);
const bool = (v: unknown) => v === true;

function parseOrderRow(r: unknown): AdminOrder | null {
  if (!isObj(r)) return null;
  const id = str(r.id), quantity = int(r.quantity), total = int(r.total_krw), version = int(r.version);
  const order = str(r.order_status), payment = str(r.payment_status);
  if (!id || quantity === null || total === null || version === null || !order || !payment) return null;
  const refund = isObj(r.refund) && int(r.refund.amount_krw) !== null && str(r.refund.status)
    ? { amountKrw: r.refund.amount_krw as number, status: r.refund.status as string }
    : null;
  return {
    id, quantity, totalKrw: total, version, orderStatus: order, paymentStatus: payment,
    displayName: str(r.display_name),
    refundStatus: str(r.refund_status) ?? "none",
    fulfillmentStatus: str(r.fulfillment_status) ?? "not_ready",
    expiresAt: str(r.expires_at),
    createdAt: str(r.created_at),
    receivedKrw: int(r.received_krw) ?? 0,
    memberNote: str(r.member_note),
    refund,
    refundableKrw: int(r.refundable_krw) ?? 0,
    canReopenRefund: bool(r.can_reopen_refund),
    canRecordLatePayment: bool(r.can_record_late_payment),
    refundAccountSubmitted: typeof r.refund_account_submitted === "boolean" ? r.refund_account_submitted : null,
  };
}

/** searchOrders 성공 결과(detail.items·total·has_more·filter_counts)를 읽는다. */
export function parseSearch(detail: Record<string, unknown> | null) {
  const rows = detail && Array.isArray(detail.items) ? detail.items : [];
  const orders = rows.map(parseOrderRow).filter((o): o is AdminOrder => o !== null);
  const fc = detail && isObj(detail.filter_counts) ? detail.filter_counts : null;
  const counts: Partial<Record<OrderViewKey, number>> = {};
  if (fc) for (const v of ORDER_VIEWS) { const n = int(fc[v.key]); if (n !== null) counts[v.key] = n; }
  return { orders, total: int(detail?.total) ?? orders.length, hasMore: bool(detail?.has_more), counts: fc ? counts : null };
}

export const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/** ISO 시각 → "2026-12-09 10:12 KST". 읽을 수 없으면 null */
export function kst(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} KST`;
}

const OPEN = (o: AdminOrder) => o.orderStatus === "active" || o.orderStatus === "cancellation_requested";
const CLOSED = (o: AdminOrder) => o.orderStatus === "cancelled" || o.orderStatus === "expired";
const SENT = (o: AdminOrder) => o.fulfillmentStatus === "shipped" || o.fulfillmentStatus === "delivered" || o.fulfillmentStatus === "released";

const FULFILL_LABEL: Record<string, string> = {
  not_ready: "아직 아님",
  preparing: "보낼 준비 중",
  ready: "보낼 준비 끝",
  shipped: "보냄",
  delivered: "받음",
  released: "전자책 열림",
};
/** 배송 상태 글(딱지 아님, 취소 가능 여부에 영향). 모르는 값은 원문. */
export const fulfillmentText = (s: string) => FULFILL_LABEL[s] ?? s;

/**
 * 이 줄에 보일 처리 상자(한 곳). 서버 조건(verify_payment·cancel_core·reject_report·refund_step)을 옮긴 것이고,
 * 반려 취소·늦게 온 돈은 서버 칸 그대로. 서버가 다시 검사하므로 화면 조건은 안내용이다.
 */
export function orderActions(o: AdminOrder) {
  const paid = o.receivedKrw > 0;
  const refundNone = o.refundStatus === "none";
  // 입금 기록(1원 이상): 입금 확인이 아니고 환불이 없으면 서버가 받는다. 알림 없이 돈이 먼저 온 입금 전도, 닫힌 주문의 늦은 돈(금액 다름으로 기록)도.
  const verify = o.paymentStatus !== "verified" && refundNone && o.orderStatus !== "completed"
    ? CLOSED(o) ? "늦게 온 돈 기록" : o.paymentStatus === "mismatch" ? "추가 입금 기록" : "입금 확인"
    : null;
  // 취소: 보냄 이상·완료 주문, 입금했다고 알림 상태는 서버가 CONFLICT. 단추 대신 까닭을 적는다. 받은 돈 0원이면 환불 없이 취소(BE-ZERO-PAYMENT-FIX).
  const cancelBlocked = SENT(o) || o.orderStatus === "completed"
    ? "이미 보냈거나 전달한 주문이라 취소할 수 없습니다."
    : OPEN(o) && o.paymentStatus === "reported"
      ? "입금했다고 알림 상태라 바로 취소할 수 없습니다. 먼저 입금 확인이나 입금 내역 없음으로 처리해 주세요."
      : null;
  const cancel = OPEN(o) && !cancelBlocked
    ? o.orderStatus === "cancellation_requested"
      ? (paid ? "취소 승인하고 환불 접수" : "취소 승인")
      : (paid ? "취소하고 환불 접수" : "신청 취소")
    : null;
  return {
    verify,
    rejectReport: OPEN(o) && o.paymentStatus === "reported",
    cancel,
    cancelBlocked,
    /** 닫힌 주문 + 금액 다름 + 환불 없음 + 받은 돈 있음: cancelOrder가 늦게 온 돈의 환불만 접수(받은 돈 0원이면 서버가 할 일 없음으로 돌려줌) */
    lateRefund: CLOSED(o) && o.paymentStatus === "mismatch" && refundNone && paid && !SENT(o),
    refundStart: o.refundStatus === "requested",
    refundComplete: o.refundStatus === "processing",
    refundReject: o.refundStatus === "requested" || o.refundStatus === "processing",
    /** reopenRefund: 서버 칸 can_reopen_refund(환불 반려 또는 끝 + 반려 기록 + 남은 돈 > 0) */
    reopenRefund: o.canReopenRefund,
    /** recordLatePayment: 서버 칸 can_record_late_payment(닫힌 신청 + 환불 끝 또는 반려) */
    latePayment: o.canRecordLatePayment,
  };
}

/**
 * 신청 거르기 칩. 열쇠는 서버 ORDER_FILTERS와 같다(admin-service). 숫자는 searchOrders filter_counts.
 * 칩 뜻(서버): todo = 입금했다고 알림·취소 요청·환불 접수·환불 진행 중, problem = 금액 다름·환불 반려.
 */
export const ORDER_VIEWS = [
  { key: "todo", label: "처리할 일" },
  { key: "problem", label: "문제" },
  { key: "all", label: "전체" },
  { key: "unpaid", label: "입금 전" },
  { key: "verified", label: "입금 확인" },
  { key: "cancelled", label: "취소·기한 지남" },
  { key: "refund", label: "환불" },
] as const;
export type OrderViewKey = (typeof ORDER_VIEWS)[number]["key"];
export const toOrderView = (v: unknown): OrderViewKey =>
  (ORDER_VIEWS.find((x) => x.key === v)?.key ?? "todo");

/** 신청 목록 한 쪽 개수와 쪽 번호(1부터, 서버 offset 상한 100000 안) */
export const PAGE_SIZE = 50;
export const toPage = (v: unknown): number => {
  const n = typeof v === "string" && /^\d{1,4}$/.test(v) ? Number(v) : 1;
  return Math.min(Math.max(n, 1), Math.floor(100_000 / PAGE_SIZE) + 1);
};

/** 돈 줄 두 번째 글: 받은 돈, 모자람·남음, 돌려줄/돌려준 돈 */
export function moneyLine(o: AdminOrder): { text: string; diff: string | null } {
  let text = `받은 돈 ${won(o.receivedKrw)}`;
  let diff: string | null = null;
  if (o.paymentStatus === "mismatch" && o.receivedKrw !== o.totalKrw) {
    diff = o.receivedKrw < o.totalKrw ? `${won(o.totalKrw - o.receivedKrw)} 모자람` : `${won(o.receivedKrw - o.totalKrw)} 더 받음`;
  }
  if (o.refund) {
    text += o.refund.status === "completed" ? ` · 돌려준 돈 ${won(o.refund.amountKrw)}` : o.refund.status === "rejected" ? " · 돌려준 돈 0원" : ` · 돌려줄 돈 ${won(o.refund.amountKrw)}`;
  }
  return { text, diff };
}

/* ── 캠페인(listCampaigns) ── */

export interface AdminCampaign {
  id: string;
  bookTitle: string;
  recruitmentStatus: string;
  recruitmentEnded: boolean;
  closesAt: string | null;
  unitPriceKrw: number | null;
  minGoalQty: number | null;
  goalBasis: string | null;
  appliedQty: number;
  verifiedQty: number;
  goalReached: boolean | null;
  shortfallCandidate: boolean;
  todo: number;
  problem: number;
  counts: Record<string, number>;
  /** 캠페인 입금 계좌. null = 사이트 기본, undefined = 목록에 칸이 없어 모름(BE-ADMIN-LIST-COLUMNS 전) */
  paymentAccountId: string | null | undefined;
}

const COUNT_KEYS = ["orders_total", "awaiting_payment", "payment_reported", "verified", "mismatch", "cancellation_requested", "cancelled", "expired", "refund_requested", "refund_processing", "refund_completed", "refund_rejected"] as const;

/** listCampaigns 성공 결과. 순서는 서버 그대로(마감 가까운 순). */
export function parseCampaigns(detail: Record<string, unknown> | null) {
  const rows = detail && Array.isArray(detail.campaigns) ? detail.campaigns : [];
  const campaigns: AdminCampaign[] = [];
  for (const r of rows) {
    if (!isObj(r)) continue;
    const id = str(r.id), status = str(r.recruitment_status);
    if (!id || !status) continue;
    const c = isObj(r.counts) ? r.counts : {};
    const counts: Record<string, number> = {};
    for (const k of COUNT_KEYS) counts[k] = int(c[k]) ?? 0;
    campaigns.push({
      id, recruitmentStatus: status,
      bookTitle: str(r.book_title) ?? "제목 없는 책",
      recruitmentEnded: bool(r.recruitment_ended),
      closesAt: str(r.closes_at),
      unitPriceKrw: int(r.unit_price_krw),
      minGoalQty: int(r.min_goal_qty),
      goalBasis: str(r.goal_basis),
      appliedQty: int(r.applied_qty) ?? 0,
      verifiedQty: int(r.verified_qty) ?? 0,
      goalReached: typeof r.goal_reached === "boolean" ? r.goal_reached : null,
      shortfallCandidate: bool(r.shortfall_candidate),
      todo: int(r.todo) ?? 0,
      problem: int(r.problem) ?? 0,
      counts,
      paymentAccountId: "payment_account_id" in r ? str(r.payment_account_id) : undefined,
    });
  }
  const t = detail && isObj(detail.totals) ? detail.totals : {};
  const totals = {
    campaigns: int(t.campaigns) ?? campaigns.length,
    todo: int(t.todo) ?? 0,
    problem: int(t.problem) ?? 0,
    paymentReported: int(t.payment_reported) ?? 0,
    cancellationRequested: int(t.cancellation_requested) ?? 0,
    refundOpen: int(t.refund_open) ?? 0,
    shortfallCandidates: int(t.shortfall_candidates) ?? 0,
  };
  return {
    campaigns, totals,
    notificationsFailed: int(detail?.notifications_failed) ?? 0,
    notificationsPending: int(detail?.notifications_pending) ?? 0,
  };
}

const RECRUIT_LABEL: Record<string, string> = { scheduled: "모집 예정", open: "모집 중", closed: "모집 마감", cancelled: "모집 취소" };

/** 카드 한 줄 설명: 모집 상태 · 마감 · 1권 값 */
export function campaignMeta(c: AdminCampaign): string {
  const status = c.recruitmentStatus === "open" && c.recruitmentEnded ? "모집 마감" : RECRUIT_LABEL[c.recruitmentStatus] ?? c.recruitmentStatus;
  const close = kst(c.closesAt);
  return [status, close ? `마감 ${close}` : null, c.unitPriceKrw !== null ? `1권 ${won(c.unitPriceKrw)}` : null].filter(Boolean).join(" · ");
}

/** 목표 줄과 막대 값. 목표 기준이 verified면 입금 확인 수량, applied면 신청 수량으로 센다. 목표가 없으면 null. */
export function campaignGoal(c: AdminCampaign) {
  if (c.minGoalQty === null || c.minGoalQty <= 0) return null;
  const byApplied = c.goalBasis === "applied";
  const qty = byApplied ? c.appliedQty : c.verifiedQty;
  const state = c.goalReached === true ? "목표 달성" : c.recruitmentEnded ? "목표 미달" : null;
  return {
    label: byApplied ? "신청" : "입금 확인",
    qty, goal: c.minGoalQty, state,
    percent: Math.min(100, Math.round((qty / c.minGoalQty) * 100)),
    basisNote: c.goalBasis === null ? "목표 기준이 아직 정해지지 않았습니다" : byApplied ? "목표는 신청 수량으로 셉니다" : "목표는 입금이 확인된 수량으로 셉니다",
  };
}

/** 카드의 처리할 일 딱지(서버 counts 그대로). 없으면 빈 배열. */
export function campaignTodoBadges(c: AdminCampaign): Badge[] {
  const n = c.counts;
  const out: Badge[] = [];
  const add = (v: number, text: string, tone: Tone) => { if (v > 0) out.push({ text: `${text} ${v}`, tone }); };
  add(n.payment_reported ?? 0, "확인 요청", "todo");
  add(n.cancellation_requested ?? 0, "취소 요청", "todo");
  add(n.mismatch ?? 0, "금액 다름", "bad");
  add((n.refund_requested ?? 0) + (n.refund_processing ?? 0), "환불", "todo");
  add(n.refund_rejected ?? 0, "환불 반려", "bad");
  if (c.shortfallCandidate) out.push({ text: "미달 전액 환불 필요", tone: "bad" });
  return out;
}

/** 한 캠페인의 신청 현황 7칸(시안 orders.html). 서버 counts 그대로. */
export function campaignStats(c: AdminCampaign) {
  const n = c.counts;
  return [
    { label: "전체 신청", value: n.orders_total ?? 0, todo: false },
    { label: "입금 전", value: n.awaiting_payment ?? 0, todo: false },
    { label: "입금 확인 요청", value: n.payment_reported ?? 0, todo: true },
    { label: "금액 다름", value: n.mismatch ?? 0, todo: true },
    { label: "입금 확인", value: n.verified ?? 0, todo: false },
    { label: "환불 처리 중", value: (n.refund_requested ?? 0) + (n.refund_processing ?? 0), todo: true },
    { label: "취소·기한 지남", value: (n.cancelled ?? 0) + (n.expired ?? 0), todo: false },
  ];
}

/** 첫 화면 '오늘 처리할 일' 칸(서버 totals 그대로) */
export function homeStats(p: ReturnType<typeof parseCampaigns>) {
  const t = p.totals;
  return [
    { label: "입금 확인 요청", value: t.paymentReported, todo: true },
    { label: "취소 요청", value: t.cancellationRequested, todo: true },
    { label: "환불 처리 중", value: t.refundOpen, todo: true },
    { label: "문제(금액 다름·환불 반려)", value: t.problem, todo: true },
    { label: "미달 환불 후보", value: t.shortfallCandidates, todo: t.shortfallCandidates > 0 },
    { label: "실패한 알림", value: p.notificationsFailed, todo: p.notificationsFailed > 0 },
    { label: "캠페인", value: t.campaigns, todo: false },
  ];
}

/* ── 알림 대기열 ── */

export const OUTBOX_VIEWS: readonly { key: NotificationStatus | "all" | "hold"; label: string }[] = [
  { key: "pending", label: "보낼 차례" },
  { key: "failed", label: "실패" },
  { key: "hold", label: "전송 확인 필요" },
  { key: "sent", label: "보냄" },
  { key: "cancelled", label: "취소함" },
  { key: "all", label: "전체" },
];
export const toOutboxView = (v: unknown): NotificationStatus | "all" | "hold" =>
  (OUTBOX_VIEWS.find((x) => x.key === v)?.key ?? "pending");

export interface OutboxItem {
  id: string;
  seq: number | null;
  kindLabel: string;
  audience: "admins" | "member";
  recipientName: string | null;
  orderId: string | null;
  campaignId: string | null;
  status: string;
  createdAt: string | null;
  cancelReason: string | null;
  /**
   * 서버 판정 보류 표식(12-12, Codex-master msg_12900edc6ca9, Backend 계약 resend_hold_at).
   * held: resend_hold_at 있음 / clear: 칸이 있고 null / unknown: 칸이 없음(옛 DB·응답 이상) → 화면은 일반 재시도·취소를 숨긴다.
   */
  hold: "held" | "clear" | "unknown";
  holdFirstSentAt: string | null;
}

export function parseOutbox(detail: Record<string, unknown> | null): { items: OutboxItem[]; counts: Record<string, number>; holdCount: number | null } {
  const rows = detail && Array.isArray(detail.items) ? detail.items : [];
  const items: OutboxItem[] = [];
  for (const r of rows) {
    if (!isObj(r)) continue;
    const id = str(r.id), status = str(r.status), kind = str(r.kind);
    if (!id || !status || !kind) continue;
    const known = (NOTIFICATION_KINDS as Record<string, { label: string } | undefined>)[kind];
    items.push({
      id, status,
      seq: int(r.seq),
      kindLabel: known?.label ?? kind,
      audience: r.audience === "admins" ? "admins" : "member",
      recipientName: str(r.recipient_name),
      orderId: str(r.order_id),
      campaignId: str(r.campaign_id),
      createdAt: str(r.created_at),
      cancelReason: str(r.cancel_reason),
      hold: !("resend_hold_at" in r) ? "unknown" : r.resend_hold_at === null ? "clear" : str(r.resend_hold_at) ? "held" : "unknown",
      holdFirstSentAt: str(r.resend_hold_first_sent_at),
    });
  }
  const c = detail && isObj(detail.counts) ? detail.counts : {};
  const pending = int(c.pending) ?? 0, failed = int(c.failed) ?? 0, sent = int(c.sent) ?? 0, cancelled = int(c.cancelled) ?? 0;
  const counts: Record<string, number> = { pending, failed, sent, cancelled, all: pending + failed + sent + cancelled };
  return { items, counts, holdCount: int(c.resend_hold) };
}

/** 전송 확인 대기(보류) 알림 한 줄(listResendHolds detail.items, Resend R3). 받는 사람 주소는 오지 않는다. */
export interface ResendHoldItem {
  id: string;
  kindLabel: string;
  audience: "admins" | "member";
  orderId: string | null;
  campaignId: string | null;
  status: string;
  attempts: number | null;
  lastError: string | null;
  firstSentAt: string | null;
  holdAt: string | null;
  createdAt: string | null;
}

export function parseResendHolds(detail: Record<string, unknown> | null): ResendHoldItem[] {
  const rows = detail && Array.isArray(detail.items) ? detail.items : [];
  const items: ResendHoldItem[] = [];
  for (const r of rows) {
    if (!isObj(r)) continue;
    const id = str(r.id), status = str(r.status), kind = str(r.kind);
    if (!id || !status || !kind) continue;
    const known = (NOTIFICATION_KINDS as Record<string, { label: string } | undefined>)[kind];
    items.push({
      id, status,
      kindLabel: known?.label ?? kind,
      audience: r.audience === "admins" ? "admins" : "member",
      orderId: str(r.order_id),
      campaignId: str(r.campaign_id),
      attempts: int(r.attempts),
      lastError: str(r.last_error),
      firstSentAt: str(r.first_sent_at),
      holdAt: str(r.hold_at),
      createdAt: str(r.created_at),
    });
  }
  return items;
}

/** 보류 원인(DB last_error 코드)을 쉬운 말로. 모르는 코드는 코드 그대로 덧붙인다. */
export function holdCauseText(code: string | null): string {
  if (code === "IDEMPOTENCY_EXPIRED") return "처음 보낸 지 23시간이 지나도록 발송 결과를 확인하지 못했습니다. 같은 메일이 두 번 가지 않도록 자동으로 다시 보내지 않고 멈췄습니다.";
  return code ? `발송 결과를 확인하지 못해 멈췄습니다(오류 코드 ${code}).` : "발송 결과를 확인하지 못해 멈췄습니다.";
}

/** 환불 계좌 보기 단추를 둘 환불 단계(서버 participation_admin_get_refund_account가 계좌를 주는 단계와 같음) */
export const refundAccountStage = (o: Pick<AdminOrder, "refundStatus">) => o.refundStatus === "requested" || o.refundStatus === "processing";

/** 입금 계좌 한 줄(listBankAccounts detail.items). 관리자는 전체 번호를 본다. */
export interface BankAccount {
  id: string;
  bankName: string;
  accountNumber: string;
  holderName: string;
  isDefault: boolean;
  active: boolean;
  openCampaigns: number;
  updatedAt: string | null;
}

export function parseBankAccounts(detail: Record<string, unknown> | null): { items: BankAccount[]; defaultId: string | null } {
  const rows = detail && Array.isArray(detail.items) ? detail.items : [];
  const items: BankAccount[] = [];
  for (const r of rows) {
    if (!isObj(r)) continue;
    const id = str(r.id), bankName = str(r.bank_name), accountNumber = str(r.account_number), holderName = str(r.holder_name);
    if (!id || !bankName || !accountNumber || !holderName) continue;
    items.push({
      id, bankName, accountNumber, holderName,
      isDefault: bool(r.is_default), active: bool(r.active),
      openCampaigns: int(r.open_campaigns) ?? 0,
      updatedAt: str(r.updated_at) ?? str(r.created_at),
    });
  }
  return { items, defaultId: detail ? str(detail.default_id) : null };
}

export const accountLine = (a: Pick<BankAccount, "bankName" | "accountNumber" | "holderName">) => `${a.bankName} ${a.accountNumber} ${a.holderName}`;

/** 즉시 끄기 DB 스위치(getLiveSwitch detail). 읽지 못하면 null */
export interface LiveSwitch { liveEnabled: boolean; changedAt: string | null; changedByName: string | null; reason: string | null }
export function parseLiveSwitch(detail: Record<string, unknown> | null): LiveSwitch | null {
  if (!detail || typeof detail.live_enabled !== "boolean") return null;
  return { liveEnabled: detail.live_enabled, changedAt: str(detail.changed_at), changedByName: str(detail.changed_by_name), reason: str(detail.reason) };
}

/**
 * 회원 신청이 실제로 열려 있는지: 환경 변수(배포 설정) 켜짐 그리고 DB 스위치 켜짐. 둘 중 하나라도 꺼지면 닫힘.
 * db가 null(읽지 못함)이면 닫힌 것으로 보인다(서버도 확인 실패를 닫힘으로 처리).
 */
export function liveSummary(env: boolean, db: boolean | null): { live: boolean; text: string } {
  if (env && db === true) return { live: true, text: "켜짐: 회원이 신청하고 입금 알림을 보낼 수 있습니다." };
  if (!env && db === true) return { live: false, text: "꺼짐: DB 스위치는 켜져 있지만 배포 설정(환경 변수)이 꺼져 있습니다." };
  if (env && db === false) return { live: false, text: "꺼짐: 배포 설정은 켜져 있지만 DB 스위치가 꺼져 있습니다." };
  if (env && db === null) return { live: false, text: "꺼짐으로 봅니다: DB 스위치를 읽지 못했습니다." };
  if (!env && db === null) return { live: false, text: "꺼짐: 배포 설정이 꺼져 있고 DB 스위치도 읽지 못했습니다." };
  return { live: false, text: "꺼짐: 배포 설정과 DB 스위치가 모두 꺼져 있습니다." };
}
