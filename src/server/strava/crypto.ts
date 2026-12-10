/**
 * BE-STRAVA-ADMIN 암호 도우미(순수, 시험 대상). 키는 기존 키링(DISTRIBUTION_TOKEN_KEY)을 그대로 쓴다.
 * - 토큰 봉투: access·refresh를 한 JSON으로 AES-256-GCM. AAD = ["vibe.strava.token", 1, athlete_id, owner_user_id, key_version]
 *   → 다른 선수·다른 관리자 줄로 옮긴 봉투는 풀리지 않는다.
 * - OAuth state: 무작위 nonce를 쿠키에 HMAC으로 묶는다(10분, 시작한 관리자 번호 포함). 쿠키는 콜백에서 지운다.
 * - 웹훅 확인 문자열: 저장하지 않고 키링 키에서 만든다(구독 만들 때 Strava가 한 번 확인).
 * 이 모듈은 process.env를 읽지 않는다. 결과 값을 로그·응답에 싣지 않는다.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Keyring } from "../distribution/connections/crypto";

const TOKEN_AAD_LABEL = "vibe.strava.token";
export const STRAVA_AAD_VERSION = 1 as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN_TEXT = /^[\x21-\x7e]{10,512}$/;

export type StravaTokens = { access: string; refresh: string };
export type StravaTokenBinding = { athleteId: string; ownerUserId: string };
export type StravaEnvelope = { keyVersion: number; aadVersion: typeof STRAVA_AAD_VERSION; ciphertext: string; nonce: string; tag: string };

function tokenAad(b: StravaTokenBinding, keyVersion: number): Buffer {
  return Buffer.from(JSON.stringify([TOKEN_AAD_LABEL, STRAVA_AAD_VERSION, b.athleteId, b.ownerUserId.toLowerCase(), keyVersion]), "utf8");
}

export function encryptTokens(keyring: Keyring, binding: StravaTokenBinding, tokens: StravaTokens): StravaEnvelope {
  if (!TOKEN_TEXT.test(tokens.access) || !TOKEN_TEXT.test(tokens.refresh)) throw new Error("token shape");
  const version = keyring.currentVersion;
  const key = keyring.key(version);
  if (!key) throw new Error("current key missing");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  cipher.setAAD(tokenAad(binding, version));
  const ct = Buffer.concat([cipher.update(JSON.stringify([tokens.access, tokens.refresh]), "utf8"), cipher.final()]);
  return { keyVersion: version, aadVersion: STRAVA_AAD_VERSION, ciphertext: ct.toString("base64"), nonce: nonce.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}

/** 실패하면 null(키 회전·변조·다른 줄). 원인은 담지 않는다. */
export function decryptTokens(keyring: Keyring, binding: StravaTokenBinding, env: StravaEnvelope): StravaTokens | null {
  if (env.aadVersion !== STRAVA_AAD_VERSION) return null;
  const key = keyring.key(env.keyVersion);
  if (!key) return null;
  try {
    const nonce = Buffer.from(env.nonce, "base64");
    const tag = Buffer.from(env.tag, "base64");
    if (nonce.length !== 12 || tag.length !== 16) return null;
    const d = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
    d.setAAD(tokenAad(binding, env.keyVersion));
    d.setAuthTag(tag);
    const text = Buffer.concat([d.update(Buffer.from(env.ciphertext, "base64")), d.final()]).toString("utf8");
    const v: unknown = JSON.parse(text);
    if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== "string" || typeof v[1] !== "string") return null;
    if (!TOKEN_TEXT.test(v[0]) || !TOKEN_TEXT.test(v[1])) return null;
    return { access: v[0], refresh: v[1] };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- OAuth state
export const STRAVA_STATE_COOKIE = "__Host-strava-oauth";
export const STRAVA_STATE_TTL_SECONDS = 600;
const STATE_NONCE = /^[A-Za-z0-9_-]{43}$/;

function stateMac(key: Buffer, body: string): string {
  return createHmac("sha256", key).update("vibe.strava.oauth.state.v1\n").update(body).digest("base64url");
}

/** 새 state와 쿠키 값. 쿠키 = v.nonce.exp.actor.mac */
export function signState(keyring: Keyring, actorId: string, now: Date): { state: string; cookieValue: string } {
  const key = keyring.key(keyring.currentVersion);
  if (!key || !UUID.test(actorId.toLowerCase())) throw new Error("state input");
  const nonce = randomBytes(32).toString("base64url");
  const exp = Math.floor(now.getTime() / 1000) + STRAVA_STATE_TTL_SECONDS;
  const body = `${keyring.currentVersion}.${nonce}.${exp}.${actorId.toLowerCase()}`;
  return { state: nonce, cookieValue: `${body}.${stateMac(key, body)}` };
}

/** 쿠키·state·지금 관리자·시각이 모두 맞을 때만 true. */
export function verifyState(keyring: Keyring, cookieValue: string | null | undefined, state: string | null | undefined, actorId: string, now: Date): boolean {
  if (typeof cookieValue !== "string" || typeof state !== "string" || !STATE_NONCE.test(state) || cookieValue.length > 300) return false;
  const parts = cookieValue.split(".");
  if (parts.length !== 5) return false;
  const [v, nonce, exp, actor, mac] = parts as [string, string, string, string, string];
  const key = /^[0-9]{1,5}$/.test(v) ? keyring.key(Number(v)) : null;
  if (!key) return false;
  const want = Buffer.from(stateMac(key, `${v}.${nonce}.${exp}.${actor}`));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return false;
  const a = Buffer.from(nonce);
  const b = Buffer.from(state);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  if (!/^[0-9]{1,12}$/.test(exp) || Number(exp) < Math.floor(now.getTime() / 1000)) return false;
  return actor === actorId.toLowerCase();
}

export function stateCookieHeader(value: string): string {
  return `${STRAVA_STATE_COOKIE}=${value}; Path=/; Max-Age=${STRAVA_STATE_TTL_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}
export function clearStateCookieHeader(): string {
  return `${STRAVA_STATE_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

// ---------------------------------------------------------------- 웹훅 확인 문자열
function verifyFor(key: Buffer): string {
  return createHmac("sha256", key).update("vibe.strava.webhook.verify.v1").digest("base64url").slice(0, 32);
}
/** 구독 만들 때 보낼 값(현재 키 기준). */
export function webhookVerifyToken(keyring: Keyring): string {
  const key = keyring.key(keyring.currentVersion);
  if (!key) throw new Error("current key missing");
  return verifyFor(key);
}
/** 받은 값이 키링의 어느 판과든 같으면 true(상수 시간 비교). */
export function checkWebhookVerifyToken(keyring: Keyring, got: string | null): boolean {
  if (typeof got !== "string" || got.length !== 32) return false;
  const b = Buffer.from(got);
  return keyring.versions().some((ver) => {
    const key = keyring.key(ver);
    if (!key) return false;
    const a = Buffer.from(verifyFor(key));
    return a.length === b.length && timingSafeEqual(a, b);
  });
}
