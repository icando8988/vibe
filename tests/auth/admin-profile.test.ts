import { beforeEach, describe, expect, it, vi } from "vitest";
import { changeAdminPassword, saveAdminDisplayName } from "@/app/admin/profile/actions";
import type { Viewer } from "@/lib/auth/viewer";

const mocks = vi.hoisted(() => ({
  getViewer: vi.fn(),
  from: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  maybeSingle: vi.fn(),
  getUser: vi.fn(),
  signIn: vi.fn(),
  sessionSignIn: vi.fn(),
  verifySignOut: vi.fn(),
  createClient: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock("@/lib/auth/viewer", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/auth/viewer")>(),
  getViewer: mocks.getViewer,
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    from: mocks.from,
    auth: { getUser: mocks.getUser, signInWithPassword: mocks.sessionSignIn, updateUser: mocks.updateUser },
  }),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/config", () => ({
  supabaseConfigFromEnv: () => ({ url: "https://project.example", publishableKey: "public-test-key" }),
}));
// 현재 비밀번호 확인용 일회용 클라이언트(쿠키 없음)
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(url); },
}));

const admin: Viewer = { kind: "member", userId: "own-account", approval: "approved", roles: ["admin"] };

function details(name: string): FormData {
  const form = new FormData();
  form.set("displayName", name);
  form.set("userId", "other-account");
  form.set("approval_status", "approved");
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getViewer.mockResolvedValue(admin);
  mocks.from.mockReturnValue({ update: mocks.update });
  mocks.update.mockReturnValue({ eq: mocks.eq });
  mocks.eq.mockReturnValue({ select: mocks.select });
  mocks.select.mockReturnValue({ maybeSingle: mocks.maybeSingle });
  mocks.maybeSingle.mockResolvedValue({ data: { id: admin.userId }, error: null });
  mocks.getUser.mockResolvedValue({ data: { user: { id: admin.userId, email: "own@example.com" } } });
  mocks.signIn.mockResolvedValue({ data: { user: { id: admin.userId }, session: { access_token: "temporary" } }, error: null });
  mocks.verifySignOut.mockResolvedValue({ error: null });
  mocks.createClient.mockReturnValue({ auth: { signInWithPassword: mocks.signIn, signOut: mocks.verifySignOut } });
  mocks.updateUser.mockResolvedValue({ error: null });
});

describe("관리자 본인 표시 이름 수정", () => {
  it.each<Viewer>([
    { kind: "anonymous", reason: "not_signed_in" },
    { ...admin, roles: ["member"] },
    { ...admin, approval: "suspended" },
  ])("승인된 관리자 권한이 없으면 쓰지 않는다 (%o)", async (viewer) => {
    mocks.getViewer.mockResolvedValue(viewer);
    await expect(saveAdminDisplayName(details("새 이름"))).rejects.toThrow(/^\/admin\/profile$/);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("로그인한 본인 행의 표시 이름만 수정한다", async () => {
    await expect(saveAdminDisplayName(details("  원더풀  "))).rejects.toThrow("notice=saved");
    expect(mocks.from).toHaveBeenCalledWith("profiles");
    expect(mocks.update).toHaveBeenCalledWith({ display_name: "원더풀" });
    expect(mocks.eq).toHaveBeenCalledWith("id", admin.userId);
  });

  it("빈 이름은 지우고, 40자를 넘으면 저장하지 않는다", async () => {
    await expect(saveAdminDisplayName(details("  "))).rejects.toThrow("notice=saved");
    expect(mocks.update).toHaveBeenLastCalledWith({ display_name: null });
    mocks.update.mockClear();
    await expect(saveAdminDisplayName(details("이".repeat(41)))).rejects.toThrow("notice=invalid_name");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("저장된 행을 확인하지 못하면 실패로 안내한다", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(saveAdminDisplayName(details("새 이름"))).rejects.toThrow("notice=save_failed");
  });
});

function pw(current: string, next: string, confirm = next): FormData {
  const form = new FormData();
  form.set("currentPassword", current);
  form.set("newPassword", next);
  form.set("newPasswordConfirm", confirm);
  form.set("username", "other@example.com");
  return form;
}

describe("관리자 본인 비밀번호 변경", () => {
  it.each<Viewer>([
    { kind: "anonymous", reason: "not_signed_in" },
    { ...admin, roles: ["member"] },
    { ...admin, approval: "pending" },
  ])("승인된 관리자가 아니면 바꾸지 않는다 (%o)", async (viewer) => {
    mocks.getViewer.mockResolvedValue(viewer);
    await expect(changeAdminPassword(pw("old-secret-1", "new-secret-1"))).rejects.toThrow(/^\/admin\/profile$/);
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it("현재 비밀번호를 로그인 계정 메일로 확인한 뒤 바꾼다(폼의 메일은 쓰지 않음)", async () => {
    await expect(changeAdminPassword(pw("old-secret-1", "new-secret-1"))).rejects.toThrow("notice=password_saved");
    expect(mocks.signIn).toHaveBeenCalledWith({ email: "own@example.com", password: "old-secret-1" });
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: "new-secret-1" });
    // 확인은 쿠키 없는 일회용 클라이언트로만 한다. 원래 세션 client의 로그인은 부르지 않는다
    expect(mocks.createClient).toHaveBeenCalledWith("https://project.example", "public-test-key", {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    expect(mocks.sessionSignIn).not.toHaveBeenCalled();
    // 확인용 임시 세션만 끝낸다
    expect(mocks.verifySignOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("현재 비밀번호가 틀리면 바꾸지 않는다", async () => {
    mocks.signIn.mockResolvedValue({ data: { user: null }, error: { code: "invalid_credentials", status: 400 } });
    await expect(changeAdminPassword(pw("wrong-pass-1", "new-secret-1"))).rejects.toThrow("notice=current_wrong");
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.sessionSignIn).not.toHaveBeenCalled();
    expect(mocks.verifySignOut).not.toHaveBeenCalled();
  });

  it("확인 로그인이 다른 계정으로 되면 바꾸지 않고, 원래 세션은 건드리지 않는다", async () => {
    mocks.signIn.mockResolvedValue({ data: { user: { id: "other-account" }, session: { access_token: "temporary" } }, error: null });
    await expect(changeAdminPassword(pw("old-secret-1", "new-secret-1"))).rejects.toThrow("notice=password_failed");
    expect(mocks.updateUser).not.toHaveBeenCalled();
    expect(mocks.sessionSignIn).not.toHaveBeenCalled();
    expect(mocks.verifySignOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("입력 검사: 현재 비밀번호 없음, 짧음, 확인 불일치, 현재와 같음", async () => {
    await expect(changeAdminPassword(pw("", "new-secret-1"))).rejects.toThrow("notice=current_required");
    await expect(changeAdminPassword(pw("old-secret-1", "short"))).rejects.toThrow("notice=invalid_password");
    await expect(changeAdminPassword(pw("old-secret-1", "new-secret-1", "new-secret-2"))).rejects.toThrow("notice=password_mismatch");
    await expect(changeAdminPassword(pw("same-secret-1", "same-secret-1"))).rejects.toThrow("notice=invalid_password");
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });

  it("시도 한도에 걸리면 한도 안내, 변경 실패는 실패 안내", async () => {
    mocks.signIn.mockResolvedValueOnce({ data: { user: null }, error: { status: 429 } });
    await expect(changeAdminPassword(pw("old-secret-1", "new-secret-1"))).rejects.toThrow("notice=rate_limited");
    mocks.updateUser.mockResolvedValueOnce({ error: { code: "unexpected_failure" } });
    await expect(changeAdminPassword(pw("old-secret-1", "new-secret-1"))).rejects.toThrow("notice=password_failed");
    mocks.updateUser.mockResolvedValueOnce({ error: { code: "weak_password" } });
    await expect(changeAdminPassword(pw("old-secret-1", "new-secret-1"))).rejects.toThrow("notice=invalid_password");
  });
});
