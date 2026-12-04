import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: vi.fn(() => { throw new Error("NEXT_NOT_FOUND"); }) }));
vi.mock("@/kits/threads/lib/auth", () => ({ requireUser: vi.fn() }));

import { notFound } from "next/navigation";
import { requireUser } from "@/kits/threads/lib/auth";
import { checkProgramAccessApi, requireProgramAccess } from "@/kits/threads/lib/access";

describe("Threads Kit 관리자 접근", () => {
  beforeEach(() => vi.clearAllMocks());

  it("관리자가 아니면 페이지를 404로 숨긴다", async () => {
    vi.mocked(requireUser).mockRejectedValue(new Error("not_admin"));
    await expect(requireProgramAccess()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalledOnce();
  });

  it("관리자가 아니면 API는 403을 반환한다", async () => {
    vi.mocked(requireUser).mockRejectedValue(new Error("not_admin"));
    await expect(checkProgramAccessApi()).resolves.toEqual({
      allowed: false,
      error: "관리자 권한이 필요합니다.",
      status: 403,
    });
  });

  it("승인된 관리자만 페이지와 API 접근을 통과한다", async () => {
    const user = { id: "00000000-0000-4000-8000-000000000001", email: null };
    vi.mocked(requireUser).mockResolvedValue(user);
    await expect(requireProgramAccess()).resolves.toEqual(user);
    await expect(checkProgramAccessApi()).resolves.toEqual({ allowed: true, user });
  });
});
