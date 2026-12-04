import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { loadKeyring } from "@/server/distribution/connections/crypto";

const aad = (ownerId: string, version: number) => Buffer.from(JSON.stringify(["autopost.kit.threads.newsblur_password", 1, ownerId, version]), "utf8");
export function encryptNewsblurPassword(ownerId: string, password: string) {
  const loaded = loadKeyring(process.env);
  if (loaded.status !== "ok") throw new Error("암호화 저장소를 사용할 수 없습니다.");
  const keyVersion = loaded.keyring.currentVersion;
  const key = loaded.keyring.key(keyVersion);
  if (!key) throw new Error("암호화 키 버전을 사용할 수 없습니다.");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
  cipher.setAAD(aad(ownerId, keyVersion));
  const ciphertext = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  return { key_version: keyVersion, aad_version: 1, ciphertext: ciphertext.toString("base64"), nonce: nonce.toString("base64"), auth_tag: cipher.getAuthTag().toString("base64") };
}

export function decryptNewsblurPassword(ownerId: string, row: { key_version: number; aad_version: number; ciphertext: string; nonce: string; auth_tag: string }): string | null {
  if (row.aad_version !== 1) return null;
  const loaded = loadKeyring(process.env);
  if (loaded.status !== "ok") return null;
  const key = loaded.keyring.key(row.key_version);
  if (!key) return null;
  try {
    const nonce = Buffer.from(row.nonce, "base64");
    const tag = Buffer.from(row.auth_tag, "base64");
    if (nonce.length !== 12 || tag.length !== 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
    decipher.setAAD(aad(ownerId, row.key_version));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(Buffer.from(row.ciphertext, "base64")), decipher.final()]).toString("utf8");
  } catch { return null; }
}
