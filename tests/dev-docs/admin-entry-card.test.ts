import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  redirect: (href: string) => { throw new Error("redirect:" + href); },
}));

const { default: AdminPage } = await import("@/app/admin/page");

// 주인님 12-03: 관리 홈 화면은 두지 않고, 관리자 로그인 뒤 바로 콘텐츠 배포 화면을 보인다.
describe("/admin", () => {
  it("콘텐츠 배포 화면으로 넘긴다(권한 판정은 콘텐츠 배포 콘솔이 맡음)", () => {
    expect(() => AdminPage()).toThrow("redirect:/admin/distribution");
  });
});
