/**
 * 관리자 권한 승인 관리 순수 함수 시험(BE-ADMIN-ROLE-APPROVAL-20261203).
 */
import { describe, expect, it } from "vitest";
import { decisionsFor, noticeOfDbError, parseNotice, parseRoleRequests, validateDecision } from "@/server/admin-roles/core";

const ID = "00000000-0000-4000-8000-0000000000a3";

function form(entries: [string, string][]): FormData {
  const fd = new FormData();
  for (const [k, v] of entries) fd.append(k, v);
  return fd;
}

describe("validateDecision", () => {
  it("승인은 사유 없이 통과, 아이디는 소문자로", () => {
    const r = validateDecision(form([["userId", ID.toUpperCase()], ["decision", "approve"], ["expectedStatus", "pending"]]));
    expect(r).toEqual({ ok: true, value: { userId: ID, decision: "approve", expectedStatus: "pending", reason: null } });
  });

  it("거절과 정지는 사유가 필요하다(빈칸만 있어도 거부)", () => {
    for (const decision of ["reject", "suspend"]) {
      const base: [string, string][] = [["userId", ID], ["decision", decision], ["expectedStatus", "pending"]];
      expect(validateDecision(form(base))).toEqual({ ok: false, notice: "reason_required" });
      expect(validateDecision(form([...base, ["reason", "   "]]))).toEqual({ ok: false, notice: "reason_required" });
    }
  });

  it("잘못된 값, 중복 값, 200자 초과 사유는 거부", () => {
    const ok: [string, string][] = [["userId", ID], ["decision", "reject"], ["expectedStatus", "pending"]];
    expect(validateDecision(form([["userId", "x"], ["decision", "approve"], ["expectedStatus", "pending"]])).ok).toBe(false);
    expect(validateDecision(form([["userId", ID], ["decision", "delete"], ["expectedStatus", "pending"]])).ok).toBe(false);
    expect(validateDecision(form([["userId", ID], ["decision", "approve"], ["expectedStatus", "admin"]])).ok).toBe(false);
    expect(validateDecision(form([...ok, ["userId", ID], ["reason", "a"]])).ok).toBe(false);
    expect(validateDecision(form([...ok, ["reason", "a"], ["reason", "b"]])).ok).toBe(false);
    expect(validateDecision(form([...ok, ["reason", "가".repeat(201)]]))).toEqual({ ok: false, notice: "invalid" });
  });

  it("폼에 actor 값이 있어도 결과에 들어가지 않는다", () => {
    const r = validateDecision(form([["userId", ID], ["decision", "approve"], ["expectedStatus", "pending"], ["actorId", ID]]));
    expect(r.ok && Object.keys(r.value)).toEqual(["userId", "decision", "expectedStatus", "reason"]);
  });
});

describe("noticeOfDbError", () => {
  it("SQLSTATE별 안내", () => {
    expect(noticeOfDbError({ code: "42501", message: "cannot decide own request" })).toBe("self");
    expect(noticeOfDbError({ code: "42501", message: "actor is not an approved distribution admin" })).toBe("denied");
    expect(noticeOfDbError({ code: "40001", message: "x" })).toBe("conflict");
    expect(noticeOfDbError({ code: "P0002", message: "x" })).toBe("not_found");
    expect(noticeOfDbError({ code: "22023", message: "reason is required" })).toBe("reason_required");
    expect(noticeOfDbError({ code: "22023", message: "transition not allowed" })).toBe("not_allowed");
    expect(noticeOfDbError({ code: "XX000" })).toBe("uncertain");
    expect(noticeOfDbError(null)).toBe("uncertain");
  });
});

describe("parseRoleRequests", () => {
  const row = {
    user_id: ID,
    email: "a@example.invalid",
    approval_status: "pending",
    role_granted_at: "2026-12-03T00:00:00Z",
    created_at: "2026-12-03T00:00:00Z",
    email_confirmed_at: null,
    approval_changed_at: null,
  };
  it("정상 행을 좁힌다", () => {
    expect(parseRoleRequests([row])?.[0]).toMatchObject({ userId: ID, status: "pending", emailConfirmedAt: null });
  });
  it("형식이 다르면 null", () => {
    expect(parseRoleRequests({})).toBeNull();
    expect(parseRoleRequests([{ ...row, approval_status: "owner" }])).toBeNull();
    expect(parseRoleRequests([{ ...row, user_id: "x" }])).toBeNull();
  });
});

describe("decisionsFor와 parseNotice", () => {
  it("DB 허용 이동과 같은 단추", () => {
    expect(decisionsFor("pending")).toEqual(["approve", "reject"]);
    expect(decisionsFor("active")).toEqual(["approve", "reject"]);
    expect(decisionsFor("approved")).toEqual(["suspend"]);
    expect(decisionsFor("rejected")).toEqual(["approve"]);
    expect(decisionsFor("suspended")).toEqual(["approve"]);
  });
  it("모르는 안내 코드는 버린다", () => {
    expect(parseNotice("saved")).toBe("saved");
    expect(parseNotice("<script>")).toBeNull();
    expect(parseNotice(["saved"])).toBeNull();
  });
});
