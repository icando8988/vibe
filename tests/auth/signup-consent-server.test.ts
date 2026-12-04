/**
 * 가입 서버 동의 검사와 동의 표시 전송 — 운영 기준(1ad9d15) 위 재기반판.
 * 공유 트리의 tests/auth/login-actions.test.ts에 있던 동의 시험(BE-SIGNUP-CONSENT-GUARD, BE-SIGNUP-CONSENT-RECORD)을
 * 운영에 있는 로그인 처리(actions.ts) 그대로 옮겼다. 실제 Supabase·네트워크 없음.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

const mocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  getViewer: vi.fn(),
  rpc: vi.fn(),
  service: { on: true },
}));
vi.mock("next/navigation", () => ({
  redirect: (href: string) => { throw new Error("redirect:" + href); },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ origin: "https://example.test" }),
}));
vi.mock("@/lib/auth/viewer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/viewer")>()),
  getViewer: mocks.getViewer,
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: { signUp: mocks.signUp, signInWithPassword: mocks.signInWithPassword, resetPasswordForEmail: mocks.resetPasswordForEmail },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseServiceClient: () => (mocks.service.on ? { rpc: mocks.rpc } : null),
}));

const { signUpWithPassword, signInWithPassword, requestPasswordReset } = await import("@/app/login/actions");
const { hasRequiredSignupConsents, SIGNUP_CONSENT_FIELDS, SIGNUP_CONSENT_CHECKED, SIGNUP_CONSENT_VERSION } =
  await import("@/app/login/signup-consent-guard");
const { newSignupConsentToken, signupConsentMetadata } = await import("@/app/login/signup-consent-token");
const { createHash } = await import("node:crypto");
const { parseLoginNotice } = await import("@/lib/auth/email-login");

const SIGNUP = { email: "new@example.com", password: "example-password-1", passwordConfirm: "example-password-1" };
const CONSENTS = { consentAge: "yes", consentTerms: "yes", consentPrivacy: "yes" };
const DENIED = "/login?notice=consent_required&mode=signup";
const admin: Viewer = { kind: "member", userId: "admin", roles: ["admin"], approval: "approved" };

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}
const without = (...names: string[]) => form(Object.fromEntries(Object.entries({ ...SIGNUP, ...CONSENTS }).filter(([k]) => !names.includes(k))));
async function redirectOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (e) {
    const m = /^redirect:(.*)$/.exec((e as Error).message);
    if (m) return m[1] ?? "";
    throw e;
  }
  throw new Error("redirect 없음");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.test");
  mocks.signUp.mockResolvedValue({ data: { session: null }, error: null });
  mocks.signInWithPassword.mockResolvedValue({ error: null });
  mocks.resetPasswordForEmail.mockResolvedValue({ error: null });
  mocks.getViewer.mockResolvedValue(admin);
  mocks.rpc.mockResolvedValue({ error: null });
  mocks.service.on = true;
});

describe("signUpWithPassword 필수 동의(운영 기준)", () => {
  it("세 칸 모두 yes면 서버 키로 근거를 한 번 발급하고, signUp에는 그 근거 하나만 싣는다(표시값·양식 값 없음)", async () => {
    expect(await redirectOf(() => signUpWithPassword(form({ ...SIGNUP, ...CONSENTS })))).toBe("/login?notice=signup_sent");
    expect(mocks.signUp).toHaveBeenCalledTimes(1);
    const arg = mocks.signUp.mock.calls[0]?.[0];
    expect(arg.email).toBe("new@example.com");
    expect(arg.options.emailRedirectTo).toContain("https://example.test");
    expect(Object.keys(arg.options.data)).toEqual(["signup_consent_token"]);
    const token = arg.options.data.signup_consent_token as string;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(arg.options.data)).not.toMatch(/yes|true|signup_consent"/);
    // 발급: 서버 키 클라이언트 rpc 한 번, DB에는 원문이 아닌 sha256 해시·정규화 이메일·현재 판만
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    const [fn, args] = mocks.rpc.mock.calls[0]!;
    expect(fn).toBe("issue_signup_consent");
    expect(args).toEqual({ p_token_hash: createHash("sha256").update(token, "utf8").digest("hex"), p_email: "new@example.com", p_version: SIGNUP_CONSENT_VERSION });
    expect(JSON.stringify(args)).not.toContain(token);
    // 발급이 signUp보다 먼저
    expect(mocks.rpc.mock.invocationCallOrder[0]!).toBeLessThan(mocks.signUp.mock.invocationCallOrder[0]!);
  });

  it("가입마다 다른 근거를 쓴다", async () => {
    await redirectOf(() => signUpWithPassword(form({ ...SIGNUP, ...CONSENTS })));
    await redirectOf(() => signUpWithPassword(form({ ...SIGNUP, ...CONSENTS })));
    const [a, b] = mocks.signUp.mock.calls.map((c) => c[0].options.data.signup_consent_token);
    expect(a).not.toBe(b);
  });

  it("근거 발급 실패(DB 오류·예외)면 unavailable, signUp 없음", async () => {
    mocks.rpc.mockResolvedValueOnce({ error: { code: "22023", message: "signup consent: version mismatch" } });
    expect(await redirectOf(() => signUpWithPassword(form({ ...SIGNUP, ...CONSENTS })))).toBe("/login?notice=unavailable&mode=signup");
    mocks.rpc.mockRejectedValueOnce(new Error("network"));
    expect(await redirectOf(() => signUpWithPassword(form({ ...SIGNUP, ...CONSENTS })))).toBe("/login?notice=unavailable&mode=signup");
    expect(mocks.signUp).not.toHaveBeenCalled();
  });

  it("서버 키가 없으면 unavailable, 발급·signUp 없음", async () => {
    mocks.service.on = false;
    expect(await redirectOf(() => signUpWithPassword(form({ ...SIGNUP, ...CONSENTS })))).toBe("/login?notice=unavailable&mode=signup");
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.signUp).not.toHaveBeenCalled();
  });

  it.each(["consentAge", "consentTerms", "consentPrivacy"])("%s 빠짐이면 consent_required, signUp 없음", async (name) => {
    expect(await redirectOf(() => signUpWithPassword(without(name)))).toBe(DENIED);
    expect(mocks.signUp).not.toHaveBeenCalled();
  });

  it("세 칸 모두 빠짐, 다른 값, 중복 값, 파일 값은 모두 거절", async () => {
    expect(await redirectOf(() => signUpWithPassword(without("consentAge", "consentTerms", "consentPrivacy")))).toBe(DENIED);
    for (const v of ["on", "true", "YES", " yes", ""]) {
      expect(await redirectOf(() => signUpWithPassword(form({ ...SIGNUP, ...CONSENTS, consentTerms: v })))).toBe(DENIED);
    }
    const dup = form({ ...SIGNUP, ...CONSENTS });
    dup.append("consentPrivacy", "yes");
    expect(await redirectOf(() => signUpWithPassword(dup))).toBe(DENIED);
    const file = form({ ...SIGNUP, ...CONSENTS });
    file.set("consentAge", new Blob(["yes"]), "yes");
    expect(await redirectOf(() => signUpWithPassword(file))).toBe(DENIED);
    expect(mocks.signUp).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("동의 거절에서도 안전한 returnTo는 그대로 이어 간다", async () => {
    const url = await redirectOf(() => signUpWithPassword(form({ ...SIGNUP, ...CONSENTS, consentAge: "", returnTo: "/stories" })));
    expect(url).toBe("/login?notice=consent_required&mode=signup&returnTo=%2Fstories");
  });

  it("이메일과 비밀번호 확인 오류가 동의 검사보다 먼저 나온다(운영 순서 유지)", async () => {
    expect(await redirectOf(() => signUpWithPassword(form({ ...SIGNUP, email: "x", consentAge: "" })))).toBe("/login?notice=invalid_email&mode=signup");
    expect(await redirectOf(() => signUpWithPassword(form({ ...SIGNUP, passwordConfirm: "other", consentAge: "" })))).toBe("/login?notice=password_mismatch&mode=signup");
  });
});

describe("로그인과 비밀번호 찾기는 동의와 상관없이 운영 동작 그대로", () => {
  it("승인 관리자 기본 로그인은 /admin, 명시한 내부 주소는 그대로", async () => {
    expect(await redirectOf(() => signInWithPassword(form({ email: "a@example.com", password: "pw" })))).toBe("/admin");
    expect(await redirectOf(() => signInWithPassword(form({ email: "a@example.com", password: "pw", returnTo: "/admin/dev-docs" })))).toBe("/admin/dev-docs");
    expect(mocks.signUp).not.toHaveBeenCalled();
  });
  it("비밀번호 찾기는 동의 칸 없이 안내로 간다", async () => {
    expect(await redirectOf(() => requestPasswordReset(form({ email: "a@example.com" })))).toBe("/login?notice=reset_sent");
  });
});

describe("동의 판정과 동의 표시", () => {
  it("consent_required는 허용 안내 목록에 있다", () => {
    expect(parseLoginNotice("consent_required")).toBe("consent_required");
  });
  it("칸 이름과 체크 값은 Front 동의 칸과 같은 상수다", () => {
    expect(SIGNUP_CONSENT_FIELDS).toEqual(["consentAge", "consentTerms", "consentPrivacy"]);
    expect(SIGNUP_CONSENT_CHECKED).toBe("yes");
    expect(hasRequiredSignupConsents(form(CONSENTS))).toBe(true);
  });
  it("판 값은 1~40자이고 DB 현재 판 함수와 같다", () => {
    expect(SIGNUP_CONSENT_VERSION.length).toBeGreaterThan(0);
    expect(SIGNUP_CONSENT_VERSION.length).toBeLessThanOrEqual(40);
    const sql = readFileSync("supabase/migrations/20261204160100_signup_consent_record.sql", "utf8");
    expect(sql).toContain(`select '${SIGNUP_CONSENT_VERSION}'::text;`);
  });
  it("근거는 32바이트 base64url, 해시는 sha256 16진 64자, 메타데이터는 근거 하나", () => {
    const { token, tokenHash } = newSignupConsentToken();
    expect(Buffer.from(token, "base64url").length).toBe(32);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(signupConsentMetadata(token)).toEqual({ signup_consent_token: token });
  });
});
