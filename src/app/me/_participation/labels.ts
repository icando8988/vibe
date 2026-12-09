/**
 * 회원 내 참여 화면 판단(FRONT-MEMBER-PARTICIPATION, 순수 함수). Backend 회원 목록(participation_member_orders R3) 한 줄을
 * 읽어 쉬운 상태 이름·한 문장·단추를 정한다. 근거: Design 시안 01 3절 대응표 + 02 2절 + Claude-master 보완(msg_cf30d4af7ac0).
 * - 단추 보이기는 서버 칸 그대로: can_report_payment, can_cancel, refund_account.can_submit. 기한 지난 입금 전(display_status expired)은 둘 다 숨김.
 * - 환불 계좌는 회원 화면에 값(가린 값 포함)을 보이지 않는다. 적었는지와 적은 시각만.
 * - 숫자·날짜는 서버 값을 그대로 쓰고 화면에서 다시 세지 않는다.
 */

export interface MemberOrder {
  id: string;
  campaignId: string;
  bookTitle: string;
  bookFormat: string | null;
  quantity: number;
  totalKrw: number;
  orderStatus: string;
  paymentStatus: string;
  refundStatus: string;
  fulfillmentStatus: string;
  displayStatus: string;
  expiresAt: string | null;
  recruitmentStatus: string | null;
  version: number;
  createdAt: string | null;
  receivedKrw: number;
  lastReport: { status: string; memberMessage: string | null } | null;
  refund: { amountKrw: number; status: string } | null;
  paymentAccount: { bankName: string; accountNumber: string; holderName: string } | null;
  canCancel: boolean;
  canReportPayment: boolean;
  refundAccount: { submitted: boolean; submittedAt: string | null; canSubmit: boolean } | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
const strOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const int = (v: unknown): number => (Number.isSafeInteger(v) ? (v as number) : 0);

/** 서버 한 줄 → MemberOrder. 꼭 있어야 할 칸(id·version·상태)이 이상하면 null(그 줄은 그리지 않음). */
export function parseMemberOrder(raw: unknown): MemberOrder | null {
  if (!isObj(raw) || typeof raw.id !== "string" || !Number.isSafeInteger(raw.version) || typeof raw.order_status !== "string") return null;
  const lr = isObj(raw.last_report) ? raw.last_report : null;
  const rf = isObj(raw.refund) ? raw.refund : null;
  const pa = isObj(raw.payment_account) ? raw.payment_account : null;
  const ra = isObj(raw.refund_account) ? raw.refund_account : null;
  return {
    id: raw.id,
    campaignId: str(raw.campaign_id),
    bookTitle: str(raw.book_title, "책"),
    bookFormat: strOrNull(raw.book_format),
    quantity: int(raw.quantity),
    totalKrw: int(raw.total_krw),
    orderStatus: raw.order_status,
    paymentStatus: str(raw.payment_status),
    refundStatus: str(raw.refund_status, "none"),
    fulfillmentStatus: str(raw.fulfillment_status),
    displayStatus: str(raw.display_status, raw.order_status),
    expiresAt: strOrNull(raw.expires_at),
    recruitmentStatus: strOrNull(raw.recruitment_status),
    version: raw.version as number,
    createdAt: strOrNull(raw.created_at),
    receivedKrw: int(raw.received_krw),
    lastReport: lr ? { status: str(lr.status), memberMessage: strOrNull(lr.member_message) } : null,
    refund: rf ? { amountKrw: int(rf.amount_krw), status: str(rf.status) } : null,
    paymentAccount:
      pa && typeof pa.bank_name === "string" && typeof pa.account_number === "string" && typeof pa.holder_name === "string"
        ? { bankName: pa.bank_name, accountNumber: pa.account_number, holderName: pa.holder_name }
        : null,
    canCancel: raw.can_cancel === true,
    canReportPayment: raw.can_report_payment === true,
    refundAccount: ra ? { submitted: ra.submitted === true, submittedAt: strOrNull(ra.submitted_at), canSubmit: ra.can_submit === true } : null,
  };
}

export const parseMemberOrders = (items: unknown[]): MemberOrder[] =>
  items.map(parseMemberOrder).filter((x): x is MemberOrder => x !== null);

export const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
function kstParts(iso: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  // 이 PC·서버의 시간대와 무관하게 한국 시간으로(9시간 더한 UTC 값을 읽음)
  const k = new Date(d.getTime() + 9 * 3600_000);
  return { m: k.getUTCMonth() + 1, d: k.getUTCDate(), w: WEEK[k.getUTCDay()]!, h: k.getUTCHours(), min: k.getUTCMinutes() };
}
/** "12월 12일(토) 오후 3:20" (한국 시간). 읽을 수 없으면 null */
export function kstDateTime(iso: string | null): string | null {
  const p = kstParts(iso);
  if (!p) return null;
  const ampm = p.h < 12 ? "오전" : "오후";
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  return `${p.m}월 ${p.d}일(${p.w}) ${ampm} ${h12}:${String(p.min).padStart(2, "0")}`;
}
/** "12월 9일" */
export function kstDate(iso: string | null): string | null {
  const p = kstParts(iso);
  return p ? `${p.m}월 ${p.d}일` : null;
}

export type Tone = "todo" | "ok" | "bad" | "off" | "plain";
export interface Badge {
  text: string;
  tone: Tone;
}
/** 문장 조각: 글 또는 강조한 기한 */
export type Part = string | { deadline: string };

export interface RowView {
  tone: Exclude<Tone, "off">;
  badges: Badge[];
  lines: Part[][];
  /** 입금 안내 보기 링크(primary면 주 단추) */
  guide: "primary" | "secondary" | null;
  report: boolean;
  /** 입금 전이면 바로 취소, 그 밖은 취소 요청 */
  cancel: "direct" | "request" | null;
  /** 환불 계좌: 처음 적기(펼침) / 적은 시각 + 고치기 / 적은 시각만 / 바꿀 수 없음 안내 */
  account: "first" | "edit" | "saved" | "locked" | null;
  reapply: boolean;
}

const REFUND_BADGE: Record<string, Badge> = {
  requested: { text: "환불 접수", tone: "todo" },
  processing: { text: "환불 진행 중", tone: "todo" },
  completed: { text: "환불 끝", tone: "ok" },
  rejected: { text: "환불 반려", tone: "bad" },
};

const deadlineOf = (o: MemberOrder) => kstDateTime(o.expiresAt);

function refundAccountMode(o: MemberOrder): RowView["account"] {
  const ra = o.refundAccount;
  if (!ra) return null;
  if (!ra.submitted) return ra.canSubmit ? "first" : null;
  return ra.canSubmit ? "edit" : "locked";
}

/** 한 줄의 이름·문장·단추. 단추 조건은 서버 칸 그대로. */
export function rowView(o: MemberOrder): RowView {
  const v: RowView = { tone: "plain", badges: [], lines: [], guide: null, report: false, cancel: null, account: null, reapply: false };
  const expired = o.displayStatus === "expired" || o.orderStatus === "expired";
  const cancelKind: RowView["cancel"] = o.canCancel && !expired ? (o.paymentStatus === "unpaid" ? "direct" : "request") : null;

  if (expired) {
    v.badges.push({ text: "기한 지나 풀림", tone: "off" });
    const open = o.recruitmentStatus === "open";
    v.lines.push(["입금 기한이 지나 신청이 풀렸습니다." + (open ? " 아직 모집 중이라 다시 신청할 수 있습니다." : "")]);
    v.reapply = open;
    return v;
  }

  if (o.orderStatus === "active") {
    const dl = deadlineOf(o);
    if (o.paymentStatus === "unpaid") {
      const rejected = o.lastReport?.status === "rejected";
      v.tone = rejected ? "bad" : "todo";
      v.badges.push(rejected ? { text: "입금 확인 안 됨", tone: "bad" } : { text: "입금 기다림", tone: "todo" });
      if (rejected) {
        v.lines.push(["알려 주신 입금을 통장에서 찾지 못했습니다."]);
        if (o.lastReport?.memberMessage) v.lines.push([`운영자 안내: ${o.lastReport.memberMessage}`]);
        v.lines.push(
          dl
            ? ["보낸 이름과 금액을 확인한 뒤 다시 알려 주세요. ", { deadline: `${dl}까지` }, " 다시 알려 주지 않으면 신청이 풀립니다."]
            : ["보낸 이름과 금액을 확인한 뒤 다시 알려 주세요."],
        );
      } else {
        v.lines.push(dl ? [{ deadline: `${dl}까지` }, " 입금해 주세요. 지나면 신청이 풀립니다."] : ["입금해 주세요."]);
      }
      v.guide = rejected ? "secondary" : "primary";
      v.report = o.canReportPayment;
    } else if (o.paymentStatus === "reported") {
      v.tone = "todo";
      v.badges.push({ text: "입금 확인 중", tone: "todo" });
      v.lines.push(["입금했다고 알려 주셨습니다. 운영자가 통장을 확인하면 이 화면에 나옵니다. 확인하는 동안 신청은 풀리지 않습니다."]);
    } else if (o.paymentStatus === "mismatch") {
      v.tone = "bad";
      v.badges.push({ text: "금액 확인 중", tone: "bad" });
      v.lines.push([`보내신 돈 ${won(o.receivedKrw)}이 신청 금액 ${won(o.totalKrw)}과 달라 운영자가 확인하고 있습니다. 결과는 이 화면에서 확인하실 수 있습니다.`]);
    } else {
      v.tone = "ok";
      v.badges.push({ text: "입금 확인됨", tone: "ok" });
      const f = o.fulfillmentStatus;
      if (f === "shipped") {
        v.badges.push({ text: "보냄", tone: "plain" });
        v.lines.push(["책을 보냈습니다. 받으시면 끝납니다."]);
      } else if (f === "delivered") {
        v.badges.push({ text: "받음", tone: "plain" });
        v.lines.push(["책이 도착했습니다."]);
      } else if (f === "released") {
        v.badges.push({ text: "전자책 열림", tone: "plain" });
        v.lines.push(["전자책을 열어 드렸습니다."]);
      } else {
        v.badges.push({ text: "책 준비 중", tone: "plain" });
        v.lines.push(["입금이 확인되었습니다. 모집이 끝나고 목표에 이르면 책을 보내 드립니다."]);
      }
    }
    v.cancel = cancelKind;
    return v;
  }

  if (o.orderStatus === "completed") {
    v.tone = "ok";
    v.badges.push({ text: "받음", tone: "ok" });
    v.lines.push(["책을 받으셨습니다. 함께해 주셔서 고맙습니다."]);
    return v;
  }

  if (o.orderStatus === "cancellation_requested") {
    v.tone = "todo";
    v.badges.push({ text: "취소 요청됨", tone: "todo" });
    v.lines.push(["취소 요청을 받았습니다. 운영자가 확인한 뒤 취소하고 환불을 접수합니다. 진행 상황은 이 화면에서 확인하실 수 있습니다."]);
    return v;
  }

  // 취소됨(회원·운영자 취소, 모집 미달 취소)
  const shortfall = o.recruitmentStatus === "cancelled";
  v.badges.push({ text: shortfall ? "모집 미달로 취소" : "취소됨", tone: "off" });
  const rs = o.refund?.status ?? (o.refundStatus === "none" ? null : o.refundStatus);
  const amount = won(o.refund?.amountKrw ?? o.receivedKrw);
  if (rs && REFUND_BADGE[rs]) v.badges.push(REFUND_BADGE[rs]!);
  v.account = rs === "requested" || rs === "processing" ? refundAccountMode(o) : null;
  if (v.account === "first") v.badges.push({ text: "계좌를 적어 주세요", tone: "todo" });

  const head = shortfall ? "모집이 목표에 못 미쳐 취소되었습니다." : "운영자가 취소를 처리했습니다.";
  if (rs === "requested" || rs === "processing") {
    v.tone = "todo";
    const doing = shortfall ? `입금하신 ${amount}을 전액 돌려드립니다.` : rs === "processing" ? `${amount}을 돌려드리는 중입니다.` : `${amount}을 돌려드릴 준비를 하고 있습니다.`;
    v.lines.push([`${head} ${doing}` + (v.account === "first" ? " 돌려받으실 계좌를 아래에 적어 주세요." : "")]);
  } else if (rs === "completed") {
    v.tone = "ok";
    v.lines.push([`${amount}을 돌려드렸습니다. 적어 주신 환불 계좌 글은 송금을 마친 뒤 지웠습니다.`]);
  } else if (rs === "rejected") {
    v.tone = "bad";
    v.lines.push(["환불이 처리되지 않았습니다. 사유는 운영자가 따로 안내합니다. 궁금하시면 문의해 주세요."]);
  } else {
    v.lines.push([shortfall ? "모집이 목표에 못 미쳐 취소되었습니다. 받은 돈이 없어 돌려드릴 돈은 없습니다." : "신청이 취소되었습니다. 받은 돈이 없어 돌려드릴 돈은 없습니다."]);
  }
  return v;
}

/** 내 참여 위 안내: 모집 미달로 취소돼 계좌를 적어야 하는 줄의 책 제목들 */
export function shortfallNeedingAccount(orders: MemberOrder[]): string[] {
  return orders.filter((o) => o.recruitmentStatus === "cancelled" && o.orderStatus === "cancelled" && rowView(o).account === "first").map((o) => o.bookTitle);
}

/** 입금 안내를 보여 줄 수 있는 줄(진행 중 입금 전, 기한 안) */
export const isPayable = (o: MemberOrder) => o.orderStatus === "active" && o.paymentStatus === "unpaid" && o.displayStatus !== "expired";

export const orderMeta = (o: MemberOrder) => {
  const day = kstDate(o.createdAt);
  return `${o.quantity.toLocaleString("ko-KR")}권 · ${won(o.totalKrw)}${day ? ` · ${day} 신청` : ""}`;
};
