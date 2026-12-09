/**
 * 회원 참여 API 공통 검사(BE-MEMBER-PARTICIPATION, server-only). 경로 파일은 이 함수들만 부르는 얇은 배선이다.
 * 순서: 실거래 스위치 → (쓰기) 같은 사이트 출처·JSON 형식 → 로그인한 승인 회원(getViewer + decideAccess).
 * - 스위치가 꺼져 있으면 로그인·입력을 보지도 않고 503 TRANSACTIONS_DISABLED(DB 연결 없음).
 * - 쿠키 세션으로 도는 쓰기라 다른 사이트에서 보낸 요청(CSRF)을 막는다: Origin이 이 요청의 출처나
 *   NEXT_PUBLIC_SITE_URL의 출처와 같아야 하고, Sec-Fetch-Site가 있으면 same-origin이어야 한다.
 * - 회원 번호는 세션에서만 꺼낸다(본문의 user_id 같은 값은 읽지 않음). 응답은 개인 데이터라 저장 금지.
 * - 실패 안내는 서버가 정한 쉬운 말만. DB 오류 원문·입력 원문은 담지 않는다.
 */
import "server-only";
import { NextResponse } from "next/server";
import { decideAccess, getViewer } from "@/lib/auth/viewer";
import { httpStatusFor, type DomainErrorCode } from "@/lib/domain/errors";
import { transactionsEnabled } from "@/lib/env";
import type { MemberOrdersOutcome, ParticipationOutcome } from "./core";
import type { RefundAccountOutcome } from "./refund-account-core";

export const NO_STORE = { "Cache-Control": "private, no-store, max-age=0" } as const;
const MAX_BODY_BYTES = 4096;

export function errorJson(code: DomainErrorCode, message: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return NextResponse.json({ ok: false, error: { code, message }, ...extra }, { status: httpStatusFor(code), headers: { ...NO_STORE, ...headers } });
}

export const disabledResponse = () =>
  errorJson("TRANSACTIONS_DISABLED", "지금은 신청을 받지 않습니다. 참여 정책과 인증이 준비되면 안내합니다.", {}, { "Retry-After": "86400" });

function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** 같은 사이트에서 보낸 쓰기 요청인지(순수 함수, 시험용으로 내보냄). */
export function isSameSiteWrite(req: Request, siteUrl: string | undefined = process.env.NEXT_PUBLIC_SITE_URL): boolean {
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin") return false;
  const origin = req.headers.get("origin");
  if (!origin || origin === "null") return false;
  const allowed = [originOf(req.url), originOf(siteUrl)].filter((x): x is string => x !== null);
  return allowed.includes(origin);
}

/** 스위치·(쓰기면) 출처·형식·로그인 회원을 확인한다. 통과하면 { userId }, 아니면 바로 돌려줄 응답. */
export async function guardMember(req: Request, mode: "read" | "write"): Promise<{ userId: string } | NextResponse> {
  if (!transactionsEnabled()) return disabledResponse();
  if (mode === "write") {
    if (!isSameSiteWrite(req)) return errorJson("FORBIDDEN", "이 사이트 화면에서만 처리할 수 있습니다.");
    const type = req.headers.get("content-type") ?? "";
    if (!/^application\/json(\s*;|$)/i.test(type)) return errorJson("INVALID_INPUT", "요청 형식이 올바르지 않습니다.");
  }
  const viewer = await getViewer();
  const access = decideAccess(viewer, "approved_member");
  if (!access.allowed || viewer.kind !== "member") {
    if (!access.allowed && (access.reason === "unauthenticated" || access.reason === "auth_not_configured")) {
      return errorJson("UNAUTHENTICATED", "로그인한 뒤 이용해 주세요.");
    }
    return errorJson("FORBIDDEN", "참여할 수 있는 회원 상태가 아닙니다.");
  }
  return { userId: viewer.userId };
}

/** JSON 본문을 읽는다(4KB까지, 객체만). 아니면 null. */
export async function readJsonObject(req: Request): Promise<Record<string, unknown> | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return null;
  try {
    const v: unknown = JSON.parse(text);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const badBody = () => errorJson("INVALID_INPUT", "요청 내용이 올바르지 않습니다.");

/** 쓰기 결과 → 응답. 새로 만든 신청은 201, 같은 요청 다시 보냄(replay)·취소·입금 알림은 200. */
export function outcomeResponse(out: ParticipationOutcome, created = false) {
  if (out.ok) {
    return NextResponse.json(
      { ok: true, replay: out.replay, message: out.message, order: out.order },
      { status: created && !out.replay ? 201 : 200, headers: NO_STORE },
    );
  }
  if (out.code === "TRANSACTIONS_DISABLED") return disabledResponse();
  return errorJson(out.code, out.message, { order: out.order, detail: out.detail });
}

/** R3 환불 계좌 적기 응답: 적은 시각만(계좌 원문은 돌려주지 않음). */
export function refundAccountResponse(out: RefundAccountOutcome) {
  if (out.ok) {
    return NextResponse.json(
      { ok: true, message: out.message, submitted_at: out.detail?.submitted_at ?? null },
      { headers: NO_STORE },
    );
  }
  if (out.code === "TRANSACTIONS_DISABLED") return disabledResponse();
  return errorJson(out.code, out.message);
}

export function listResponse(out: MemberOrdersOutcome, single: boolean) {
  if (!out.ok) {
    if (out.code === "TRANSACTIONS_DISABLED") return disabledResponse();
    return errorJson(out.code, out.message);
  }
  return NextResponse.json(single ? { ok: true, item: out.items[0] } : { ok: true, items: out.items }, { headers: NO_STORE });
}

/** 정수 칸(숫자 또는 숫자 글자). 아니면 NaN — 서버 함수가 거절한다. */
export function intField(v: unknown): number {
  if (typeof v === "number") return Number.isSafeInteger(v) ? v : Number.NaN;
  if (typeof v === "string" && /^\d{1,9}$/.test(v)) return Number(v);
  return Number.NaN;
}
export const strField = (v: unknown): string => (typeof v === "string" ? v : "");
export const optStrField = (v: unknown): string | null => (typeof v === "string" ? v : null);
