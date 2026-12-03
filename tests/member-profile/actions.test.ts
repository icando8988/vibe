import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

const m = vi.hoisted(() => ({ getViewer: vi.fn(), save: vi.fn(), getUser: vi.fn(), updateUser: vi.fn(), verify: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Error("redirect:" + u); } }));
vi.mock("@/lib/auth/viewer", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/viewer")>()), getViewer: m.getViewer }));
vi.mock("@/server/member-profile/service", () => ({ saveMyContact: m.save }));
vi.mock("@/server/admin-profile/verify-password", () => ({ verifyCurrentPassword: m.verify }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: m.getUser, updateUser: m.updateUser } }) }));
const { saveMyProfileAction, changeMyPasswordAction } = await import("@/app/me/profile/actions");

const pending: Viewer = { kind: "member", userId: "me", roles: ["member"], approval: "pending" };
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const NEW = "새비밀번호-충분히-김-1";

describe("내 정보 서버 동작", () => {
  beforeEach(() => {
    m.getViewer.mockReset().mockResolvedValue(pending);
    m.save.mockReset().mockResolvedValue("saved");
    m.getUser.mockReset().mockResolvedValue({ data: { user: { id: "me", email: "me@example.com" } } });
    m.updateUser.mockReset().mockResolvedValue({ error: null });
    m.verify.mockReset().mockResolvedValue("ok");
  });

  it("승인 대기 회원도 저장할 수 있고, 주소에는 안내 코드만 남는다", async () => {
    const f = fd({ name: "홍길동", phone: "010-1234-5678" });
    await expect(saveMyProfileAction(f)).rejects.toThrow(/^redirect:\/me\/profile\?notice=saved$/);
    expect(m.save).toHaveBeenCalledWith(f);
  });

  it("비로그인은 로그인으로 보내고 저장·비밀번호 확인을 하지 않는다", async () => {
    m.getViewer.mockResolvedValue({ kind: "anonymous", reason: "not_signed_in" });
    await expect(saveMyProfileAction(fd({ name: "x" }))).rejects.toThrow("redirect:/login?returnTo=%2Fme%2Fprofile");
    await expect(changeMyPasswordAction(fd({ currentPassword: "a", newPassword: NEW, newPasswordConfirm: NEW }))).rejects.toThrow("redirect:/login?returnTo=%2Fme%2Fprofile");
    expect(m.save).not.toHaveBeenCalled();
    expect(m.verify).not.toHaveBeenCalled();
  });

  it("비밀번호: 현재 비밀번호를 본인 메일과 id로 확인한 뒤 바꾼다", async () => {
    await expect(changeMyPasswordAction(fd({ currentPassword: "옛-비밀번호", newPassword: NEW, newPasswordConfirm: NEW }))).rejects.toThrow("redirect:/me/profile?notice=password_saved");
    expect(m.verify).toHaveBeenCalledWith("me@example.com", "옛-비밀번호", "me");
    expect(m.updateUser).toHaveBeenCalledWith({ password: NEW });
  });

  it.each([
    [{ currentPassword: "", newPassword: NEW, newPasswordConfirm: NEW }, "current_required"],
    [{ currentPassword: "a", newPassword: "짧", newPasswordConfirm: "짧" }, "invalid_password"],
    [{ currentPassword: "a", newPassword: NEW, newPasswordConfirm: NEW + "x" }, "password_mismatch"],
    [{ currentPassword: NEW, newPassword: NEW, newPasswordConfirm: NEW }, "invalid_password"],
  ])("입력 오류 %o는 %s, 확인·변경 없음", async (o, notice) => {
    await expect(changeMyPasswordAction(fd(o))).rejects.toThrow(`redirect:/me/profile?notice=${notice}`);
    expect(m.verify).not.toHaveBeenCalled();
    expect(m.updateUser).not.toHaveBeenCalled();
  });

  it.each([["wrong", "current_wrong"], ["rate_limited", "rate_limited"], ["mismatch", "password_failed"], ["unavailable", "password_failed"]])("현재 비밀번호 확인 %s면 %s, 변경 없음", async (check, notice) => {
    m.verify.mockResolvedValue(check);
    await expect(changeMyPasswordAction(fd({ currentPassword: "a", newPassword: NEW, newPasswordConfirm: NEW }))).rejects.toThrow(`redirect:/me/profile?notice=${notice}`);
    expect(m.updateUser).not.toHaveBeenCalled();
  });

  it("세션 사용자가 다르면 확인하지 않고 실패", async () => {
    m.getUser.mockResolvedValue({ data: { user: { id: "other", email: "o@example.com" } } });
    await expect(changeMyPasswordAction(fd({ currentPassword: "a", newPassword: NEW, newPasswordConfirm: NEW }))).rejects.toThrow("redirect:/me/profile?notice=password_failed");
    expect(m.verify).not.toHaveBeenCalled();
  });
});
