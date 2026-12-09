/**
 * R3 회원 환불 계좌(주인님 결정 11항, Claude-master msg_476afad02793). 순수 로직: 검사·암호화·풀기·DB 함수 부르기.
 *
 * - 환불이 접수된 주문에만 회원이 적는다. 관리자만 본다. 환불이 완료되면 DB 트리거가 지운다.
 * - 계좌 원문은 서버 안에서만 AES-256-GCM(DISTRIBUTION_TOKEN_KEY 키링, 기존 키 저장소와 같은 방식)으로 암호화한다.
 *   DB에는 봉투(key_version·aad_version·ciphertext·nonce·tag)만 있고, 감사·알림·오류 문장에는 원문이 없다.
 * - AAD = JSON ["vibe.participation.refund_account", 1, order_id, key_version] → 다른 주문 행으로 옮긴 봉투는 풀리지 않는다.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Keyring, KeyringResult } from "@/server/distribution/connections/crypto";
import {
  callRpcData,
  disabled,
  failure,
  isDomainCode,
  isRecord,
  parseOrder,
  UNAVAILABLE,
  UUID,
  type ParticipationDeps,
  type ParticipationOutcome,
} from "./core";

type Failure = Extract<ParticipationOutcome, { ok: false }>;

export interface RefundAccountDeps extends ParticipationDeps {
  /** 서비스 배선이 loadKeyring(process.env)로 채운다. 시험은 가짜 키링. */
  loadKeyring: () => KeyringResult;
}

export interface RefundAccountPlain {
  bank_name: string;
  account_number: string;
  holder_name: string;
}

export type RefundAccountOutcome =
  | { ok: true; replay: boolean; message: string; detail: Record<string, unknown> | null }
  | Failure;

const AAD_LABEL = "vibe.participation.refund_account";
const AAD_VERSION = 1 as const;
const ACCOUNT_NUMBER = /^[0-9][0-9-]{4,38}[0-9]$/;

export interface RefundEnvelope {
  key_version: number;
  aad_version: number;
  ciphertext: string;
  nonce: string;
  tag: string;
}

function aad(orderId: string, keyVersion: number): Buffer {
  return Buffer.from(JSON.stringify([AAD_LABEL, AAD_VERSION, orderId, keyVersion]), "utf8");
}

/** 입력 검사. 계좌번호는 빈칸을 빼고 숫자·하이픈 6~40자, 은행·예금주 1~40자(앞뒤 빈칸 제거). */
export function checkRefundAccount(input: { bankName?: unknown; accountNumber?: unknown; holderName?: unknown }):
  | { ok: true; plain: RefundAccountPlain }
  | { ok: false; message: string } {
  const t = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const bank = t(input.bankName);
  const holder = t(input.holderName);
  if (bank === "" || [...bank].length > 40 || holder === "" || [...holder].length > 40) {
    return { ok: false, message: "은행 이름과 예금주는 1~40자로 적어 주세요." };
  }
  const number = typeof input.accountNumber === "string" ? input.accountNumber.replace(/\s/g, "") : "";
  if (!ACCOUNT_NUMBER.test(number) || number.includes("--")) {
    return { ok: false, message: "계좌번호는 숫자와 하이픈(-)으로 6~40자로 적어 주세요." };
  }
  return { ok: true, plain: { bank_name: bank, account_number: number, holder_name: holder } };
}

export function encryptRefundAccount(keyring: Keyring, orderId: string, plain: RefundAccountPlain): RefundEnvelope {
  const version = keyring.currentVersion;
  const key = keyring.key(version);
  if (!key) throw new Error("keyring current key missing");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad(orderId, version));
  const ct = Buffer.concat([cipher.update(JSON.stringify(plain), "utf8"), cipher.final()]);
  return {
    key_version: version,
    aad_version: AAD_VERSION,
    ciphertext: ct.toString("base64"),
    nonce: nonce.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

/** 풀기 실패(키 없음·다른 주문·변조)는 null. 원인은 알리지 않는다. */
export function decryptRefundAccount(keyring: Keyring, orderId: string, env: RefundEnvelope): RefundAccountPlain | null {
  try {
    if (env.aad_version !== AAD_VERSION) return null;
    const key = keyring.key(env.key_version);
    if (!key) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(env.nonce, "base64"));
    decipher.setAAD(aad(orderId, env.key_version));
    decipher.setAuthTag(Buffer.from(env.tag, "base64"));
    const text = Buffer.concat([decipher.update(Buffer.from(env.ciphertext, "base64")), decipher.final()]).toString("utf8");
    const v: unknown = JSON.parse(text);
    if (!isRecord(v) || typeof v.bank_name !== "string" || typeof v.account_number !== "string" || typeof v.holder_name !== "string") {
      return null;
    }
    return { bank_name: v.bank_name, account_number: v.account_number, holder_name: v.holder_name };
  } catch {
    return null;
  }
}

function parseResult(raw: unknown): RefundAccountOutcome {
  if (!isRecord(raw) || typeof raw.ok !== "boolean" || typeof raw.message !== "string") {
    return failure("NOT_CONFIGURED", UNAVAILABLE) as Failure;
  }
  const detail = isRecord(raw.detail) ? raw.detail : null;
  if (raw.ok) {
    if (raw.code !== null) return failure("NOT_CONFIGURED", UNAVAILABLE) as Failure;
    return { ok: true, replay: raw.replay === true, message: raw.message, detail };
  }
  if (!isDomainCode(raw.code)) return failure("NOT_CONFIGURED", UNAVAILABLE) as Failure;
  const order = raw.order == null ? null : parseOrder(raw.order);
  return failure(raw.code, raw.message, order ?? undefined, detail ?? undefined) as Failure;
}

function keyringOf(deps: RefundAccountDeps): Keyring | null {
  try {
    const r = deps.loadKeyring();
    return r.status === "ok" ? r.keyring : null;
  } catch {
    return null;
  }
}

/** 회원이 환불 계좌를 적음(본인 주문, 환불 접수됨). userId는 검증된 세션에서. */
export async function submitRefundAccount(
  deps: RefundAccountDeps,
  input: { userId: string; orderId: string; bankName: unknown; accountNumber: unknown; holderName: unknown },
): Promise<RefundAccountOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  if (!UUID.test(input.userId) || !UUID.test(input.orderId)) return failure("INVALID_INPUT", "주문 정보가 올바르지 않습니다.") as Failure;
  const c = checkRefundAccount(input);
  if (!c.ok) return failure("INVALID_INPUT", c.message) as Failure;
  const keyring = keyringOf(deps);
  if (!keyring) return failure("NOT_CONFIGURED", UNAVAILABLE) as Failure;
  const env = encryptRefundAccount(keyring, input.orderId, c.plain);
  const r = await callRpcData(deps, "participation_member_set_refund_account", {
    p_user_id: input.userId,
    p_order_id: input.orderId,
    p_key_version: env.key_version,
    p_aad_version: env.aad_version,
    p_ciphertext: env.ciphertext,
    p_nonce: env.nonce,
    p_tag: env.tag,
  });
  return "data" in r ? parseResult(r.data) : (r as Failure);
}

/**
 * 관리자가 환불 계좌 보기(볼 때마다 DB가 감사 기록). detail: { submitted, submitted_at?, refund_status, account? }
 * 봉투를 풀 수 없으면(키가 바뀜·변조) NOT_CONFIGURED. 회원에게 다시 적어 달라고 안내.
 */
export async function getRefundAccount(
  deps: RefundAccountDeps,
  input: { actorId: string; orderId: string },
): Promise<RefundAccountOutcome> {
  if (!deps.enabled) return disabled() as Failure;
  if (!UUID.test(input.actorId) || !UUID.test(input.orderId)) return failure("INVALID_INPUT", "처리 정보가 올바르지 않습니다.") as Failure;
  const keyring = keyringOf(deps);
  if (!keyring) return failure("NOT_CONFIGURED", UNAVAILABLE) as Failure;
  const r = await callRpcData(deps, "participation_admin_get_refund_account", { p_actor_id: input.actorId, p_order_id: input.orderId });
  if (!("data" in r)) return r as Failure;
  const out = parseResult(r.data);
  if (!out.ok || !out.detail || out.detail.submitted !== true) return out;
  const e = out.detail.envelope;
  if (
    !isRecord(e) || typeof e.key_version !== "number" || typeof e.aad_version !== "number" || typeof e.ciphertext !== "string" ||
    typeof e.nonce !== "string" || typeof e.tag !== "string"
  ) {
    return failure("NOT_CONFIGURED", UNAVAILABLE) as Failure;
  }
  const plain = decryptRefundAccount(keyring, input.orderId, e as unknown as RefundEnvelope);
  if (!plain) return failure("NOT_CONFIGURED", "환불 계좌를 읽을 수 없습니다. 회원에게 다시 적어 달라고 안내해 주세요.") as Failure;
  const { envelope: _drop, ...rest } = out.detail;
  void _drop;
  return { ...out, detail: { ...rest, account: plain } };
}
