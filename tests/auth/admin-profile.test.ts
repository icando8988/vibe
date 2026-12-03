import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveAdminDisplayName } from "@/app/admin/profile/actions";
import type { Viewer } from "@/lib/auth/viewer";

const mocks = vi.hoisted(() => ({
  getViewer: vi.fn(),
  from: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock("@/lib/auth/viewer", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/auth/viewer")>(),
  getViewer: mocks.getViewer,
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ from: mocks.from }),
}));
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
