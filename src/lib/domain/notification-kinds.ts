/**
 * F05 운영 알림 종류(DB notification_outbox.kind check 목록과 같아야 한다. tests/server/notification-outbox-core.test.ts가 대조).
 * label은 관리자 화면과 나중의 발송기 제목 초안에 쓰는 쉬운 이름이다. 실제 발송은 SMTP 키·발송 도메인 뒤.
 */
export const NOTIFICATION_KINDS = Object.freeze({
  "member.order_applied": { audience: "member", label: "신청을 받았어요(입금 안내)" },
  "member.payment_verified": { audience: "member", label: "입금을 확인했어요" },
  "member.payment_mismatch": { audience: "member", label: "입금 금액을 확인하고 있어요" },
  "member.payment_report_rejected": { audience: "member", label: "입금 내역을 찾지 못했어요" },
  "member.order_cancelled": { audience: "member", label: "신청이 취소됐어요" },
  "member.order_expired": { audience: "member", label: "입금 기한이 지나 신청이 풀렸어요" },
  "member.refund_requested": { audience: "member", label: "환불을 접수했어요" },
  "member.refund_completed": { audience: "member", label: "환불을 마쳤어요" },
  "member.refund_rejected": { audience: "member", label: "환불이 반려됐어요" },
  "member.goal_reached": { audience: "member", label: "목표를 달성했어요" },
  "admin.payment_reported": { audience: "admins", label: "입금 확인 요청이 들어왔어요" },
  "admin.cancellation_requested": { audience: "admins", label: "취소 요청이 들어왔어요" },
  "admin.payment_mismatch": { audience: "admins", label: "금액 대조가 필요한 입금이 있어요" },
  "admin.goal_reached": { audience: "admins", label: "캠페인이 목표를 달성했어요" },
  "admin.campaign_cancelled": { audience: "admins", label: "캠페인 모집이 취소됐어요" },
  // BE-MEMBER-PARTICIPATION R2(20261209200000): 입금 계좌·실거래 스위치가 바뀌면 관리자(주인님) 알림
  "admin.bank_account_changed": { audience: "admins", label: "입금 계좌가 바뀌었어요" },
  "admin.live_switch_changed": { audience: "admins", label: "실거래 스위치가 바뀌었어요" },
  // R3(20261209210000): 회원이 환불 받을 계좌를 적음(계좌 원문은 알림에 없음)
  "admin.refund_account_submitted": { audience: "admins", label: "환불 계좌가 들어왔어요" },
} as const);

export type NotificationKind = keyof typeof NOTIFICATION_KINDS;
export type NotificationStatus = "pending" | "sent" | "failed" | "cancelled";
export const NOTIFICATION_STATUSES: readonly NotificationStatus[] = Object.freeze(["pending", "sent", "failed", "cancelled"]);

/** 실제 발송 스위치. SMTP 키·발송 도메인 결정 전까지 false 고정(발송기도 아직 없음). */
export const NOTIFICATION_SENDING_ENABLED = false as const;
