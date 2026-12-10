/**
 * 발행 허브 — 워드프레스 응용 프로그램 비밀번호 봉투(순수, 시험 대상).
 * - 저장소는 기존 운영자 API 키 표(distribution_operator_api_keys), provider = "wordpress_app_password"(DB 제약은 허브 migration이 넓힘).
 * - 암호화 방식·AAD 모양은 운영자 키와 같다: JSON ["autopost.operator.api_key", 1, provider, key_version], AES-256-GCM(DISTRIBUTION_TOKEN_KEY 키링).
 * - 연결 화면 키 목록(API_KEY_PROVIDERS)에는 넣지 않는다. 그 목록·effectiveEnv는 모르는 provider 행을 건너뛰므로 이 행은 허브만 읽는다.
 * - 응용 프로그램 비밀번호는 "xxxx xxxx xxxx xxxx xxxx xxxx"(공백 포함) 모양이라 공백을 모두 뺀 24자(영문·숫자)로 저장·검사한다.
 *   워드프레스는 공백 없이 보내도 받는다.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Keyring } from "../distribution/connections/crypto";

export const WP_PASSWORD_PROVIDER = "wordpress_app_password" as const;
const AAD_LABEL = "autopost.operator.api_key";
const AAD_VERSION = 1 as const;
const WP_APP_PASSWORD = /^[A-Za-z0-9]{24}$/;

export type WpPasswordEnvelope = { keyVersion: number; aadVersion: typeof AAD_VERSION; ciphertext: string; nonce: string; tag: string };

/** 공백(띄어쓰기·줄바꿈·nbsp 포함)을 모두 빼고 24자 영문·숫자면 그 값, 아니면 null. */
export function normalizeWpAppPassword(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.replace(/[\s\u00A0\u200B\u3000]/g, "");
  return WP_APP_PASSWORD.test(v) ? v : null;
}

function aad(keyVersion: number): Buffer {
  return Buffer.from(JSON.stringify([AAD_LABEL, AAD_VERSION, WP_PASSWORD_PROVIDER, keyVersion]), "utf8");
}

export function encryptWpPassword(keyring: Keyring, value: string): WpPasswordEnvelope {
  const version = keyring.currentVersion;
  const key = keyring.key(version);
  if (!key) throw new Error("current key missing");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  cipher.setAAD(aad(version));
  const ct = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return { keyVersion: version, aadVersion: AAD_VERSION, ciphertext: ct.toString("base64"), nonce: nonce.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}

/** 실패하면 null(키 회전·변조·다른 provider 행·모양 틀림). 원인은 담지 않는다. */
export function decryptWpPassword(keyring: Keyring, env: WpPasswordEnvelope): string | null {
  if (env.aadVersion !== AAD_VERSION) return null;
  const key = keyring.key(env.keyVersion);
  if (!key) return null;
  try {
    const nonce = Buffer.from(env.nonce, "base64");
    const tag = Buffer.from(env.tag, "base64");
    if (nonce.length !== 12 || tag.length !== 16) return null;
    const d = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
    d.setAAD(aad(env.keyVersion));
    d.setAuthTag(tag);
    const value = Buffer.concat([d.update(Buffer.from(env.ciphertext, "base64")), d.final()]).toString("utf8");
    return WP_APP_PASSWORD.test(value) ? value : null;
  } catch {
    return null;
  }
}
