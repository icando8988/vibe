import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { decryptNewsblurPassword, encryptNewsblurPassword } from "@/kits/threads/lib/newsblur-crypto";

const ownerId = "00000000-0000-4000-8000-000000000001";
const otherOwnerId = "00000000-0000-4000-8000-000000000002";
const key = Buffer.alloc(32, 9).toString("base64");

describe("NewsBlur 비밀번호 봉투 암호화", () => {
  afterEach(() => { delete process.env.DISTRIBUTION_TOKEN_KEY; });

  it("암호문을 저장하고 같은 소유자·키로만 복호화한다", () => {
    process.env.DISTRIBUTION_TOKEN_KEY = `v1:${key}`;
    const envelope = encryptNewsblurPassword(ownerId, "example-password");
    expect(envelope.ciphertext).not.toContain("example-password");
    expect(decryptNewsblurPassword(ownerId, envelope)).toBe("example-password");
    expect(decryptNewsblurPassword(otherOwnerId, envelope)).toBeNull();
  });

  it("인증 태그가 바뀌거나 키가 없으면 복호화하지 않는다", () => {
    process.env.DISTRIBUTION_TOKEN_KEY = `v1:${key}`;
    const envelope = encryptNewsblurPassword(ownerId, "example-password");
    const tag = Buffer.from(envelope.auth_tag, "base64");
    tag[0] = tag[0]! ^ 1;
    expect(decryptNewsblurPassword(ownerId, { ...envelope, auth_tag: tag.toString("base64") })).toBeNull();
    delete process.env.DISTRIBUTION_TOKEN_KEY;
    expect(decryptNewsblurPassword(ownerId, envelope)).toBeNull();
  });

  it("키링이 준비되지 않으면 암호화를 거부한다", () => {
    delete process.env.DISTRIBUTION_TOKEN_KEY;
    expect(() => encryptNewsblurPassword(ownerId, "example-password")).toThrow("암호화 저장소");
  });
});
