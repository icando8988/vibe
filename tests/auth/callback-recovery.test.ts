import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  exchangeCodeForSession: vi.fn(),
  verifyOtp: vi.fn(),
  client: true,
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () =>
    mocks.client ? { auth: { exchangeCodeForSession: mocks.exchangeCodeForSession, verifyOtp: mocks.verifyOtp } } : null,
}));

const { GET } = await import("@/app/auth/callback/route");

function call(query: string) {
  return GET(new NextRequest(`https://site.example/auth/callback?${query}`));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.client = true;
  mocks.exchangeCodeForSession.mockResolvedValue({ error: null });
  mocks.verifyOtp.mockResolvedValue({ error: null });
});

describe("메일 링크 복귀: 비밀번호 재설정(recovery)", () => {
  it("token_hash 재설정 링크는 세션을 만든 뒤 새 비밀번호 화면으로 보낸다(다른 브라우저에서 열어도 됨)", async () => {
    const res = await call("token_hash=hash-value&type=recovery");
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: "hash-value", type: "recovery" });
    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toBe("https://site.example/login/update-password");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("재설정 링크의 next는 무시한다(외부 주소나 다른 화면으로 보내지 않음)", async () => {
    for (const next of ["%2Fme", "https%3A%2F%2Fevil.example", "%2F%2Fevil.example", "%2Fadmin"]) {
      const res = await call(`token_hash=h&type=recovery&next=${next}`);
      expect(res.headers.get("location")).toBe("https://site.example/login/update-password");
    }
  });

  it("재설정 토큰이 틀리거나 만료되면 실패 안내로 보낸다", async () => {
    mocks.verifyOtp.mockResolvedValue({ error: { code: "otp_expired" } });
    const res = await call("token_hash=old&type=recovery");
    expect(res.headers.get("location")).toBe("https://site.example/login?notice=callback_failed");
  });

  it("옛 PKCE code 링크도 같은 브라우저면 계속 받는다(템플릿 바꾸기 전 메일 호환)", async () => {
    const res = await call("code=pkce-code&next=%2Flogin%2Fupdate-password");
    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith("pkce-code");
    expect(res.headers.get("location")).toBe("https://site.example/login/update-password");
    mocks.exchangeCodeForSession.mockResolvedValue({ error: { code: "bad_code_verifier" } });
    const failed = await call("code=pkce-code&next=%2Flogin%2Fupdate-password");
    expect(failed.headers.get("location")).toBe("https://site.example/login?notice=callback_failed");
  });

  it("가입 인증 등 다른 종류는 기존처럼 안전한 next를 따른다", async () => {
    const res = await call("token_hash=h&type=signup&next=%2Fme");
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: "h", type: "signup" });
    expect(res.headers.get("location")).toBe("https://site.example/me");
    const outside = await call("token_hash=h&type=signup&next=https%3A%2F%2Fevil.example");
    expect(outside.headers.get("location")).toBe("https://site.example/me");
  });

  it("허용 목록 밖 type이나 빈 요청은 세션을 만들지 않는다", async () => {
    for (const q of ["token_hash=h&type=unknown", "", "type=recovery"]) {
      const res = await call(q);
      expect(res.headers.get("location")).toBe("https://site.example/login?notice=callback_failed");
    }
    expect(mocks.verifyOtp).not.toHaveBeenCalled();
    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("Supabase 연결이 없으면 실패 안내", async () => {
    mocks.client = false;
    const res = await call("token_hash=h&type=recovery");
    expect(res.headers.get("location")).toBe("https://site.example/login?notice=callback_failed");
  });
});
