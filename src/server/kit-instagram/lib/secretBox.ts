import "server-only";
import {
  SecretToken,
  decryptCredential,
  encryptCredential,
  loadKeyring,
  type CredentialEnvelope,
  type Keyring,
} from "@/server/distribution/connections/crypto";

// 인스타 키트 v1.11 이식: 토큰·비밀번호 평문 저장 대신 사이트 키 저장소와 같은 암호화(DISTRIBUTION_TOKEN_KEY, AES-256-GCM).
// 주인님 12-03 "평문 대신 암호화", Claude-IT12master 결정 C(채널 연결은 키트 그대로, 토큰은 암호화).
// 같은 열에 "enc:v1:" + base64(JSON 봉투)로 저장한다. 묶음 정보(회원·용도)가 다르면 풀리지 않는다.
// 사이트 decryptCredential은 꺼낸 값이 10~4096자 공백 없는 영문 기호여야 통과하므로, 평문을 base64url로 바꾸고 고정 앞머리를 붙여 넣는다.

export const SEALED_PREFIX = "enc:v1:";
const INNER_PREFIX = "kitsecret:"; // 10자 — 빈 문자열이 아니면 늘 10자 이상
const MAX_PLAIN = 3000; // 봉투 안 base64url이 사이트 상한 4096자를 넘지 않게(3000바이트 → 4000자)

export type KitSecretPurpose = "newsblur_password" | "instagram_access_token" | "platform_access_token" | "platform_refresh_token" | "pending_connection";

const binding = (ownerId: string, purpose: KitSecretPurpose) => ({ ownerId, channel: "kit_instagram", providerAccountId: purpose });

function keyringOrNull(): Keyring | null {
  const r = loadKeyring(process.env);
  return r.status === "ok" ? r.keyring : null;
}

export function isSealed(stored: unknown): stored is string {
  return typeof stored === "string" && stored.startsWith(SEALED_PREFIX);
}

/** 평문을 봉투로. 키가 없거나 값이 비었거나 너무 길면 null(호출부는 저장하지 않고 안내). */
export function sealKitSecret(ownerId: string, purpose: KitSecretPurpose, plain: string, keyring: Keyring | null = keyringOrNull()): string | null {
  if (!keyring || !ownerId || !plain || Buffer.byteLength(plain, "utf8") > MAX_PLAIN) return null;
  const inner = INNER_PREFIX + Buffer.from(plain, "utf8").toString("base64url");
  const env = encryptCredential(keyring, binding(ownerId, purpose), new SecretToken(inner));
  return SEALED_PREFIX + Buffer.from(JSON.stringify(env), "utf8").toString("base64");
}

/** 봉투를 평문으로. 봉투가 아니거나(옛 평문 포함) 풀리지 않으면 null — fail closed(다시 연결 필요). */
export function openKitSecret(ownerId: string, purpose: KitSecretPurpose, stored: unknown, keyring: Keyring | null = keyringOrNull()): string | null {
  if (!keyring || !ownerId || !isSealed(stored)) return null;
  let env: CredentialEnvelope;
  try {
    env = JSON.parse(Buffer.from(stored.slice(SEALED_PREFIX.length), "base64").toString("utf8")) as CredentialEnvelope;
  } catch {
    return null;
  }
  if (!env || typeof env !== "object") return null;
  const r = decryptCredential(keyring, binding(ownerId, purpose), env);
  if (!r.ok) return null;
  const inner = r.token.reveal();
  if (!inner.startsWith(INNER_PREFIX)) return null;
  return Buffer.from(inner.slice(INNER_PREFIX.length), "base64url").toString("utf8");
}

/** 키 저장소가 준비됐는지(연결·저장 버튼 앞에서 안내용). */
export function kitSecretReady(): boolean {
  return keyringOrNull() !== null;
}
