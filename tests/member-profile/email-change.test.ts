import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

const m = vi.hoisted(() => ({ getViewer: vi.fn(), getUser: vi.fn(), updateUser: vi.fn(), verify: vi.fn(), origin: "https://site.example" as string | null, client: true }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error("redirect:" + u); } }));
vi.mock("next/headers", () => ({ headers: async () => ({ get: (k: string) => (k === "origin" ? m.origin : null) }) }));
vi.mock("@/lib/auth/viewer", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/viewer")>()), getViewer: m.getViewer }));
vi.mock("@/server/member-profile/service", () => ({ saveMyContact: vi.fn() }));
vi.mock("@/server/admin-profile/verify-password", () => ({ verifyCurrentPassword: m.verify }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => (m.client ? { auth: { getUser: m.getUser, updateUser: m.updateUser } } : null) }));
const { requestEmailChangeAction } = await import("@/app/me/profile/actions");

const admin: Viewer = { kind: "member", userId: "me", roles: ["admin"], approval: "approved" };
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const ok = { newEmail: " New@Example.com ", currentPassword: "지금-비밀번호", returnTo: "/admin/profile" };

describe("로그인 이메일 변경 요청", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://site.example");
    m.getViewer.mockReset().mockResolvedValue(admin);
    m.getUser.mockReset().mockResolvedValue({ data: { user: { id: "me", email: "Old@Example.com" } } });
    m.updateUser.mockReset().mockResolvedValue({ error: null });
    m.verify.mockReset().mockResolvedValue("ok");
    m.client = true;
  });

  it("재인증 뒤 소문자로 맞춘 새 주소와 고정 콜백으로 요청하고, 부른 화면으로 돌아간다", async () => {
    await expect(requestEmailChangeAction(fd(ok))).rejects.toThrow(/^redirect:\/admin\/profile\?notice=email_change_sent$/);
    expect(m.verify).toHaveBeenCalledWith("old@example.com", "지금-비밀번호", "me");
    expect(m.updateUser).toHaveBeenCalledWith({ email: "new@example.com" }, { emailRedirectTo: "https://site.example/auth/callback?type=email_change&next=%2Fadmin%2Fprofile" });
  });

  it("돌아갈 화면은 두 곳만(그 밖은 /me/profile)", async () => {
    await expect(requestEmailChangeAction(fd({ ...ok, returnTo: "https://evil.example" }))).rejects.toThrow("redirect:/me/profile?notice=email_change_sent");
    await expect(requestEmailChangeAction(fd({ ...ok, returnTo: "/me/profile" }))).rejects.toThrow("redirect:/me/profile?notice=email_change_sent");
  });

  it.each([
    [{ newEmail: "주소아님" }, "invalid_email"],
    [{ newEmail: "" }, "invalid_email"],
    [{ currentPassword: "" }, "current_required"],
    [{ newEmail: "OLD@example.com" }, "same_email"],
  ])("%o는 %s, 재인증·변경 없음", async (o, notice) => {
    await expect(requestEmailChangeAction(fd({ ...ok, ...o }))).rejects.toThrow(`redirect:/admin/profile?notice=${notice}`);
    expect(m.verify).not.toHaveBeenCalled();
    expect(m.updateUser).not.toHaveBeenCalled();
  });

  it.each([["wrong", "current_wrong"], ["rate_limited", "rate_limited"], ["mismatch", "email_change_failed"], ["unavailable", "email_change_failed"]])("재인증 %s면 %s, 변경 없음", async (check, notice) => {
    m.verify.mockResolvedValue(check);
    await expect(requestEmailChangeAction(fd(ok))).rejects.toThrow(`redirect:/admin/profile?notice=${notice}`);
    expect(m.updateUser).not.toHaveBeenCalled();
  });

  it("이미 쓰는 주소는 따로 알리지 않고, 보내기 한도는 rate_limited", async () => {
    m.updateUser.mockResolvedValue({ error: { code: "email_exists", status: 422 } });
    await expect(requestEmailChangeAction(fd(ok))).rejects.toThrow("redirect:/admin/profile?notice=email_change_failed");
    m.updateUser.mockResolvedValue({ error: { code: "over_email_send_rate_limit", status: 429 } });
    await expect(requestEmailChangeAction(fd(ok))).rejects.toThrow("redirect:/admin/profile?notice=rate_limited");
  });

  it("비로그인은 로그인으로, 세션 사용자가 다르거나 사이트 주소가 없으면 실패(재인증 없음)", async () => {
    m.getViewer.mockResolvedValueOnce({ kind: "anonymous", reason: "not_signed_in" });
    await expect(requestEmailChangeAction(fd(ok))).rejects.toThrow("redirect:/login?returnTo=%2Fme%2Fprofile");
    m.getUser.mockResolvedValueOnce({ data: { user: { id: "other", email: "o@example.com" } } });
    await expect(requestEmailChangeAction(fd(ok))).rejects.toThrow("redirect:/admin/profile?notice=email_change_failed");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    m.origin = null;
    await expect(requestEmailChangeAction(fd(ok))).rejects.toThrow("redirect:/admin/profile?notice=email_change_failed");
    m.origin = "https://site.example";
    expect(m.verify).not.toHaveBeenCalled();
  });
});
