/**
 * F05 운영 알림 발송기 서버 배선(server-only, BE-NOTIFICATION-SENDER).
 * 필요한 설정 이름(값은 주인님이 Vercel에 넣음, 이 코드는 값을 기록·출력하지 않는다):
 *   NOTIFICATION_SENDING   정확히 "on"일 때만 발송(기본 꺼짐). 실거래 스위치 TRANSACTIONS_ENABLED=on도 함께 켜져 있어야 한다.
 *   RESEND_API_KEY         Resend API 키(보내기 권한만 있는 키 권장)
 *   NOTIFICATION_EMAIL_FROM 발신 주소, 예: "원더풀 오디세이 <no-reply@send.wonderfulodyssey.com>"(인증된 도메인 주소)
 *   NEXT_PUBLIC_SITE_URL   메일 안 링크의 사이트 주소(https)
 *   CRON_SECRET            예약 실행 경로 /api/notifications/send 보호(Bearer)
 *   (DB는 기존 service_role 연결)
 */
import "server-only";
import { transactionsEnabled } from "@/lib/env";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import { resendTransport, runNotificationSender, SENDER_DEFAULT_MAX, type SenderDeps, type SenderRpc, type SenderRunResult } from "./sender-core";

export function notificationSendingEnabled(): boolean {
  return process.env.NOTIFICATION_SENDING === "on" && transactionsEnabled();
}

export const notificationSenderDeps: SenderDeps = {
  get enabled() {
    return notificationSendingEnabled();
  },
  get from() {
    return (process.env.NOTIFICATION_EMAIL_FROM ?? "").trim() || null;
  },
  get siteUrl() {
    return (process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().replace(/\/+$/, "") || null;
  },
  getClient: () => createSupabaseServiceClient() as unknown as SenderRpc | null,
  get transport() {
    const key = (process.env.RESEND_API_KEY ?? "").trim();
    return key ? resendTransport(key, fetch) : null;
  },
};

export function sendPendingNotifications(max = SENDER_DEFAULT_MAX): Promise<SenderRunResult> {
  return runNotificationSender(notificationSenderDeps, { max });
}
