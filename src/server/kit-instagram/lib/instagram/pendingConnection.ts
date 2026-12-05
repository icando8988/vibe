import "server-only";
import type { InstagramBusinessAccount } from "./client";
import { openKitSecret, sealKitSecret } from "@/server/kit-instagram/lib/secretBox";

// OAuth 콜백과 페이지 선택 화면(accounts/select) 사이에서 access token을 잠깐
// 들고 있는 데 쓰는 httpOnly 쿠키. 사용자가 페이지를 확정 선택하기 전까지는
// insta_accounts 테이블에 아무것도 저장하지 않는다.
// 이식: 쿠키 값은 secretBox 봉투(회원 id에 묶임) — 평문 토큰이 브라우저 쿠키에 남지 않고, 고쳐 쓴 값은 풀리지 않는다.
export const PENDING_INSTAGRAM_CONNECTION_COOKIE = "insta_pending_connection";

export interface PendingInstagramConnection {
  accessToken: string;
  /** null이면 만료 없음(통합 로그인 시스템 사용자 토큰). */
  expiresInSeconds: number | null;
  candidates: InstagramBusinessAccount[];
  /** 어느 콜백에서 왔는지. 없으면 facebook_login(이전 쿠키 호환). unified_login 후보는 pageId=igUserId, pageName="". */
  authMethod?: PendingAuthMethod;
}

export type PendingAuthMethod = "facebook_login" | "unified_login";

/** 쿠키의 방식 값. 모르는 값·없음은 facebook_login. */
export function pendingAuthMethod(p: Pick<PendingInstagramConnection, "authMethod">): PendingAuthMethod {
  return p.authMethod === "unified_login" ? "unified_login" : "facebook_login";
}

export function sealPendingConnection(userId: string, pending: PendingInstagramConnection): string | null {
  return sealKitSecret(userId, "pending_connection", JSON.stringify(pending));
}

export function openPendingConnection(userId: string, raw: string | undefined): PendingInstagramConnection | null {
  const plain = openKitSecret(userId, "pending_connection", raw);
  if (!plain) return null;
  try {
    const p = JSON.parse(plain) as PendingInstagramConnection;
    return p && typeof p.accessToken === "string" && Array.isArray(p.candidates) ? p : null;
  } catch {
    return null;
  }
}
