/**
 * 가입 서버 동의 검사와 동의 표시 전송 — 운영 기준(1ad9d15) 위 재기반판.
 * 공유 트리의 tests/auth/login-actions.test.ts에 있던 동의 시험(BE-SIGNUP-CONSENT-GUARD, BE-SIGNUP-CONSENT-RECORD)을
 * 운영에 있는 로그인 처리(actions.ts) 그대로 옮겼다. 실제 Supabase·네트워크 없음.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

const mocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  getViewer: vi.fn(),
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

const { signUpWithPassword, signInWithPassword, requestPasswordReset } = await import("@/app/login/actions");
const { hasRequiredSignupConsents, SIGNUP_CONSENT_FIELDS, SIGNUP_CONSENT_CHECKED, SIGNUP_CONSENT_VERSION, signupConsentMetadata } =
  await import("@/app/login/signup-consent-guard");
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
});

describe("signUpWithPassword 필수 동의(운영 기준)", () => {
  it("세 칸 모두 yes면 signUp을 한 번 부르고, 양식 값이 아닌 정해진 동의 표시와 판만 싣는다", async () => {
    expect(await redirectOf(() => signUpWithPassword(form({ ...SIGNUP, ...CONSENTS })))).toBe("/login?notice=signup_sent");
    expect(mocks.signUp).toHaveBeenCalledTimes(1);
    const arg = mocks.signUp.mock.calls[0]?.[0];
    expect(arg.email).toBe("new@example.com");
    expect(arg.options.emailRedirectTo).toContain("https://example.test");
    expect(arg.options.data).toEqual({ signup_consent: { age: true, terms: true, privacy: true, version: SIGNUP_CONSENT_VERSION } });
    expect(Object.keys(arg.options.data)).toEqual(["signup_consent"]);
    expect(JSON.stringify(arg.options.data)).not.toContain("yes");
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
  it("동의 표시는 판 값 1~40자이고 세 칸 모두 true", () => {
    const m = signupConsentMetadata();
    expect(m.signup_consent).toMatchObject({ age: true, terms: true, privacy: true });
    expect(m.signup_consent.version.length).toBeGreaterThan(0);
    expect(m.signup_consent.version.length).toBeLessThanOrEqual(40);
  });
});
