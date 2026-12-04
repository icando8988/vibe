/**
 * 일반 회원 자동 활성화(BE-AUTO-SIGNUP-ACTIVATION-20261202) — 앱 쪽 판정.
 * active = 이메일 인증 뒤 자동 활성 회원. 회원 기능은 열리고, 관리자 기능의 승인 조건(approved)은 아니다.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => null }));

const { decideAccess, toApproval } = await import("@/lib/auth/viewer");
const { decideDistributionAccess, showAdminEntry } = await import("@/components/distribution-console/access");
const { resolveAccess } = await import("@/server/dev-docs/access-core");

type Member = { kind: "member"; userId: string; approval: "pending" | "active" | "approved" | "rejected" | "suspended"; roles: ("member" | "admin")[] };
const m = (approval: Member["approval"], roles: Member["roles"] = ["member"]): Member => ({ kind: "member", userId: "u1", approval, roles });

describe("회원 기능 판정", () => {
  it("active와 approved는 회원 기능 허용", () => {
    expect(decideAccess(m("active"), "approved_member")).toEqual({ allowed: true });
    expect(decideAccess(m("approved"), "approved_member")).toEqual({ allowed: true });
  });
  it("pending은 승인 대기, rejected·suspended는 거부", () => {
    expect(decideAccess(m("pending"), "approved_member")).toEqual({ allowed: false, reason: "pending_approval" });
    expect(decideAccess(m("rejected"), "approved_member")).toEqual({ allowed: false, reason: "forbidden" });
    expect(decideAccess(m("suspended"), "approved_member")).toEqual({ allowed: false, reason: "forbidden" });
  });
  it("DB 값 해석: active는 그대로, 모르는 값은 pending(가장 낮은 권한)", () => {
    expect(toApproval("active")).toBe("active");
    expect(toApproval("ACTIVE")).toBe("pending");
    expect(toApproval("member")).toBe("pending");
    expect(toApproval(null)).toBe("pending");
  });
});

describe("관리자 경계", () => {
  it("active 회원에게 admin 역할이 있어도 배포 콘솔·관리 링크는 not_approved", () => {
    expect(decideDistributionAccess(m("active", ["member", "admin"]))).toEqual({ allowed: false, reason: "not_approved" });
    expect(showAdminEntry(m("active", ["member", "admin"]))).toBe(false);
    expect(decideDistributionAccess(m("approved", ["member", "admin"]))).toEqual({ allowed: true });
  });
  it("active 회원은 admin 역할이 있어도 개발 문서 not_approved", () => {
    const projects = { ok: true as const, list: [] };
    expect(resolveAccess(m("active", ["member", "admin"]), projects)).toEqual({ kind: "denied", reason: "not_approved" });
    expect(resolveAccess(m("active"), projects)).toEqual({ kind: "denied", reason: "forbidden" });
  });
  it("active 회원(역할 없음)은 decideAccess admin도 거부", () => {
    expect(decideAccess(m("active"), "admin")).toEqual({ allowed: false, reason: "forbidden" });
  });
});
