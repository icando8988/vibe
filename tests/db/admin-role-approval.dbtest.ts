/**
 * 관리자 권한 승인 관리(BE-ADMIN-ROLE-APPROVAL-20261203) — migration 20261203010000 실행 시험.
 * 대상: Supabase 대체 스텁 위 PostgreSQL(PGlite). 고정 UUID와 메일은 시험용 가짜 값이다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const U = {
  ADM: "00000000-0000-4000-8000-0000000000a1", // 승인 관리자(행위자)
  ADM2: "00000000-0000-4000-8000-0000000000a2", // 다른 승인 관리자
  REQ: "00000000-0000-4000-8000-0000000000a3", // 관리자 요청, pending
  REQACT: "00000000-0000-4000-8000-0000000000a4", // 관리자 요청, 이미 활성 회원
  SUS: "00000000-0000-4000-8000-0000000000a5", // 정지된 관리자
  MEM: "00000000-0000-4000-8000-0000000000a6", // 일반 회원(역할 없음), pending
  MEMACT: "00000000-0000-4000-8000-0000000000a7", // 일반 회원, active
} as const;

let db: Db;
// 가입 묶음(20261202010000)이 있으면 active 상태가 있다. 운영 기준(1ad9d15)만이면 없다. 둘 다에서 돌도록 나눈다.
let hasActive = false;

const svc = (sql: string, params: unknown[] = []) => run(db, "service_role", null, sql, params);
const decide = (actor: string, user: string, decision: string, expected: string, reason: string | null = "사유") =>
  svc("select public.admin_decide_role_request($1, $2, $3, $4, $5) as v", [actor, user, decision, expected, reason]);

beforeAll(async () => {
  db = await freshDb();
  const def = await db.query("select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'profiles_approval_status_check'");
  hasActive = String((def.rows[0] as { d: string }).d).includes("'active'");
  const ACTIVE = hasActive ? "active" : "approved";
  const rows = Object.entries(U)
    .map(([k, id]) => `('${id}', 'rr-${k.toLowerCase()}@example.invalid')`)
    .join(", ");
  await exec(
    db,
    `insert into auth.users (id, email) values ${rows};
     update public.profiles set approval_status = 'approved' where id in ('${U.ADM}', '${U.ADM2}');
     update public.profiles set approval_status = '${ACTIVE}' where id = '${U.MEMACT}';
     update public.profiles set approval_status = '${hasActive ? "active" : "pending"}' where id = '${U.REQACT}';
     update public.profiles set approval_status = 'suspended' where id = '${U.SUS}';
     insert into public.role_assignments (user_id, role, granted_by) values
       ('${U.ADM}', 'admin', '${U.ADM}'), ('${U.ADM2}', 'admin', '${U.ADM}'), ('${U.REQ}', 'admin', '${U.ADM}'),
       ('${U.REQACT}', 'admin', '${U.ADM}'), ('${U.SUS}', 'admin', '${U.ADM}');`,
  );
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("실행 권한", () => {
  for (const role of ["anon", "authenticated"] as const) {
    it(`${role}는 두 함수를 실행할 수 없다`, async () => {
      expect((await run(db, role, U.ADM, "select * from public.admin_list_role_requests($1)", [U.ADM])).code).toBe("42501");
      expect(
        (await run(db, role, U.ADM, "select public.admin_decide_role_request($1, $2, 'approve', 'pending', null)", [U.ADM, U.REQ]))
          .code,
      ).toBe("42501");
    });
  }

  it("승인 관리자가 아닌 actor는 거부(대기 관리자, 정지 관리자, 일반 회원, 빈 값)", async () => {
    for (const actor of [U.REQ, U.SUS, U.MEMACT]) {
      expect((await svc("select * from public.admin_list_role_requests($1)", [actor])).code).toBe("42501");
      expect((await decide(actor, U.REQACT, "approve", "active")).code).toBe("42501");
    }
    expect((await svc("select * from public.admin_list_role_requests(null)")).code).toBe("42501");
  });
});

describe("목록", () => {
  it("admin 역할 계정만, 승인 전 계정이 먼저, 일반 회원 없음", async () => {
    const r = await svc("select user_id, email, approval_status from public.admin_list_role_requests($1)", [U.ADM]);
    expect(r.ok).toBe(true);
    const ids = r.rows.map((x) => x.user_id);
    expect(ids).toHaveLength(5);
    expect(ids).not.toContain(U.MEM);
    expect(ids).not.toContain(U.MEMACT);
    const statuses = r.rows.map((x) => x.approval_status);
    const firstApproved = statuses.indexOf("approved");
    expect(statuses.slice(firstApproved).every((s) => s === "approved")).toBe(true);
    expect(r.rows.find((x) => x.user_id === U.REQ)?.email).toBe("rr-req@example.invalid");
  });
});

describe("결정", () => {
  it("pending 요청 승인 → approved, 바꾼 사람과 감사 기록", async () => {
    await db.exec("begin");
    try {
      await db.exec("set local role service_role");
      const v = await db.query("select public.admin_decide_role_request($1, $2, 'approve', 'pending', null) as v", [U.ADM, U.REQ]);
      expect(v.rows[0]).toEqual({ v: "approved" });
      await db.exec("reset role");
      const p = await db.query("select approval_status, approval_changed_by from public.profiles where id = $1", [U.REQ]);
      expect(p.rows[0]).toEqual({ approval_status: "approved", approval_changed_by: U.ADM });
      const a = await db.query(
        "select actor_id, actor_kind, action, target_id, detail from public.audit_events where target_id = $1",
        [U.REQ],
      );
      expect(a.rows).toEqual([
        {
          actor_id: U.ADM,
          actor_kind: "admin",
          action: "admin_role.approve",
          target_id: U.REQ,
          detail: { from: "pending", to: "approved", role_removed: false },
        },
      ]);
      const gate = await db.query(
        "select set_config('request.jwt.claim.sub', $1, true), private.is_distribution_admin() as v",
        [U.REQ],
      );
      expect((gate.rows[0] as { v: boolean }).v).toBe(true);
    } finally {
      await db.exec("rollback");
    }
  });

  it("pending 요청 거절 → rejected, 역할 행 유지", async () => {
    expect((await decide(U.ADM, U.REQ, "reject", "pending")).rows[0]).toEqual({ v: "rejected" });
  });

  it("활성 회원의 요청 거절 → 회원 상태 active 유지, admin 역할 행만 지움", async (ctx) => {
    if (!hasActive) ctx.skip();
    await db.exec("begin");
    try {
      await db.exec("set local role service_role");
      await db.query("select public.admin_decide_role_request($1, $2, 'reject', 'active', '불필요') as v", [U.ADM, U.REQACT]);
      await db.exec("reset role");
      const p = await db.query("select approval_status from public.profiles where id = $1", [U.REQACT]);
      expect(p.rows[0]).toEqual({ approval_status: "active" });
      const r = await db.query("select count(*)::int as n from public.role_assignments where user_id = $1", [U.REQACT]);
      expect(r.rows[0]).toEqual({ n: 0 });
      const a = await db.query("select reason, detail from public.audit_events where target_id = $1", [U.REQACT]);
      expect(a.rows).toEqual([{ reason: "불필요", detail: { from: "active", to: "active", role_removed: true } }]);
    } finally {
      await db.exec("rollback");
    }
  });

  it("승인 관리자 정지 → suspended, 정지 해제(approve) → approved", async () => {
    expect((await decide(U.ADM, U.ADM2, "suspend", "approved")).rows[0]).toEqual({ v: "suspended" });
    expect((await decide(U.ADM, U.SUS, "approve", "suspended", null)).rows[0]).toEqual({ v: "approved" });
  });

  it("자기 자신은 바꿀 수 없다", async () => {
    expect((await decide(U.ADM, U.ADM, "suspend", "approved")).code).toBe("42501");
  });

  it("일반 회원(역할 없음)은 대상이 아니다", async () => {
    expect((await decide(U.ADM, U.MEM, "approve", "pending")).code).toBe("42501");
    expect((await decide(U.ADM, U.MEMACT, "suspend", hasActive ? "active" : "approved")).code).toBe("42501");
  });

  it("화면 상태와 지금 상태가 다르면 거부", async () => {
    expect((await decide(U.ADM, U.REQ, "approve", "active")).code).toBe("40001");
    expect((await decide(U.ADM, U.REQ, "approve", null as unknown as string)).code).toBe("40001");
  });

  it("허용하지 않는 이동과 잘못된 결정값은 거부", async () => {
    expect((await decide(U.ADM, U.REQ, "suspend", "pending")).code).toBe("22023");
    expect((await decide(U.ADM, U.ADM2, "reject", "approved")).code).toBe("22023");
    expect((await decide(U.ADM, U.ADM2, "approve", "approved")).code).toBe("22023");
    expect((await decide(U.ADM, U.REQ, "delete", "pending")).code).toBe("22023");
  });

  it("거절·정지는 사유 필수, 200자 초과 거부", async () => {
    expect((await decide(U.ADM, U.REQ, "reject", "pending", null)).code).toBe("22023");
    expect((await decide(U.ADM, U.REQ, "reject", "pending", "   ")).code).toBe("22023");
    expect((await decide(U.ADM, U.REQ, "reject", "pending", "가".repeat(201))).code).toBe("22023");
  });

  it("없는 계정은 거부", async () => {
    expect((await decide(U.ADM, "00000000-0000-4000-8000-0000000000ff", "approve", "pending")).code).toBe("P0002");
  });

  it("실패한 요청은 상태와 감사 기록을 바꾸지 않는다", async () => {
    const p = await svc("select approval_status from public.profiles where id = $1", [U.REQ]);
    expect(p.rows[0]).toEqual({ approval_status: "pending" });
    const a = await run(db, null, null, "select count(*)::int as n from public.audit_events");
    expect(a.rows[0]).toEqual({ n: 0 });
  });
});
