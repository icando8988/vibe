import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ exchangeCodeForSession: vi.fn(), verifyOtp: vi.fn(), getUser: vi.fn(), client: true }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () =>
    mocks.client
      ? { auth: { exchangeCodeForSession: mocks.exchangeCodeForSession, verifyOtp: mocks.verifyOtp, getUser: mocks.getUser } }
      : null,
}));
const { GET } = await import("@/app/auth/callback/route");
const call = (q: string) => GET(new NextRequest(`https://site.example/auth/callback?${q}`));
const loc = async (q: string) => (await call(q)).headers.get("location");

const SESSION = { access_token: "a", refresh_token: "r" };
const ME = "https://site.example/me/profile";
const ADMIN = "https://site.example/admin/profile";

/** 확인 성공: 세션이 만들어졌는지, 다시 읽은 사용자에게 대기 중 새 주소가 남았는지 */
function verified(session: unknown, newEmail: string | null) {
  mocks.verifyOtp.mockResolvedValue({ data: { session, user: null }, error: null });
  mocks.exchangeCodeForSession.mockResolvedValue({ data: { session, user: null }, error: null });
  mocks.getUser.mockResolvedValue({ data: { user: { id: "me", email: "old@example.com", new_email: newEmail } }, error: null });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.client = true;
  verified(SESSION, null);
});

describe("메일 링크 복귀: 이메일 변경(email_change)", () => {
  it("확인이 끝나면(세션 있음, 대기 주소 없음) 바꿨습니다 안내", async () => {
    expect(await loc("token_hash=h&type=email_change")).toBe(`${ME}?notice=email_change_confirmed`);
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ token_hash: "h", type: "email_change" });
    const res = await call("token_hash=h&type=email_change");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("양쪽 확인: 첫 링크(세션 없음)는 partial, 두 번째 링크는 confirmed", async () => {
    verified(null, "new@example.com");
    expect(await loc("token_hash=old-link&type=email_change")).toBe(`${ME}?notice=email_change_partial`);
    verified(SESSION, null);
    expect(await loc("token_hash=new-link&type=email_change")).toBe(`${ME}?notice=email_change_confirmed`);
  });

  it("순서가 바뀌어도(새 주소 먼저) 첫 링크는 partial, 마지막 링크만 confirmed", async () => {
    verified(SESSION, "new@example.com"); // 세션은 있어도 대기 주소가 남음
    expect(await loc("token_hash=new-link&type=email_change")).toBe(`${ME}?notice=email_change_partial`);
    verified(SESSION, null);
    expect(await loc("token_hash=old-link&type=email_change")).toBe(`${ME}?notice=email_change_confirmed`);
  });

  it("이미 끝난 링크를 다시 누르면(확인 오류) 실패 안내, 완료 안내 없음", async () => {
    mocks.verifyOtp.mockResolvedValue({ data: { session: null, user: null }, error: { message: "Email link is invalid or has expired" } });
    expect(await loc("token_hash=used&type=email_change")).toBe(`${ME}?notice=email_change_failed`);
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it("판정이 애매하면 partial: 사용자 읽기 오류, 사용자 없음, 예외, 응답에 data 없음", async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: "x" } });
    expect(await loc("token_hash=h&type=email_change")).toBe(`${ME}?notice=email_change_partial`);
    mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    expect(await loc("token_hash=h&type=email_change")).toBe(`${ME}?notice=email_change_partial`);
    mocks.getUser.mockRejectedValueOnce(new Error("network"));
    expect(await loc("token_hash=h&type=email_change")).toBe(`${ME}?notice=email_change_partial`);
    mocks.verifyOtp.mockResolvedValueOnce({ error: null });
    expect(await loc("token_hash=h&type=email_change")).toBe(`${ME}?notice=email_change_partial`);
  });

  it("PKCE code 방식도 같은 판정", async () => {
    expect(await loc("code=c&type=email_change")).toBe(`${ME}?notice=email_change_confirmed`);
    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith("c");
    verified(null, "new@example.com");
    expect(await loc("code=c&type=email_change")).toBe(`${ME}?notice=email_change_partial`);
  });

  it("돌아갈 화면은 /admin/profile과 /me/profile 두 곳만, 그 밖과 없음은 /me/profile", async () => {
    expect(await loc("token_hash=h&type=email_change&next=%2Fadmin%2Fprofile")).toBe(`${ADMIN}?notice=email_change_confirmed`);
    verified(null, "n@example.com");
    expect(await loc("token_hash=h&type=email_change&next=%2Fadmin%2Fprofile")).toBe(`${ADMIN}?notice=email_change_partial`);
    for (const next of ["%2Fadmin", "https%3A%2F%2Fevil.example", "%2F%2Fevil.example", "%2Fadmin%2Fprofile%3Fx%3D1", ""]) {
      expect(await loc(`token_hash=h&type=email_change&next=${next}`)).toBe(`${ME}?notice=email_change_partial`);
    }
    mocks.verifyOtp.mockResolvedValue({ data: {}, error: { message: "expired" } });
    expect(await loc("token_hash=h&type=email_change&next=%2Fadmin%2Fprofile")).toBe(`${ADMIN}?notice=email_change_failed`);
  });

  it("값 없음, 연결 없음은 실패 안내", async () => {
    expect(await loc("type=email_change")).toBe(`${ME}?notice=email_change_failed`);
    mocks.client = false;
    expect(await loc("token_hash=h&type=email_change")).toBe(`${ME}?notice=email_change_failed`);
  });

  it("다른 종류는 그대로: 실패는 로그인 안내, 성공은 next(사용자 재확인 없음)", async () => {
    mocks.verifyOtp.mockResolvedValue({ data: {}, error: { message: "x" } });
    expect(await loc("token_hash=h&type=signup")).toBe("https://site.example/login?notice=callback_failed");
    verified(SESSION, null);
    expect(await loc("token_hash=h&type=signup&next=%2Fme")).toBe("https://site.example/me");
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
});
