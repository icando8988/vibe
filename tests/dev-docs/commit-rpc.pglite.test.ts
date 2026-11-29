/**
 * DEV-DOCS-ADMIN-HARDEN-R2-20261130 — public.dev_docs_commit(20261129120000) DB 경계 시험(PGlite 왕복).
 * `PGLITE_PROJECT`가 있을 때만 실행(skip은 통과 아님). 실제 Supabase·네트워크·키 없음.
 * 확인: ① 서비스 계층(SupabaseStore + service.ts) 정상 흐름이 그대로 통과(CLI service_role·화면 authenticated)
 *       ② PostgREST 직접 호출 우회(상태 건너뛰기·필수 값 누락·기록 위조·기록 없는 변경)를 DB가 거절
 *       ③ 형식 오류는 dev_docs:invalid(P0001)로만 거절, 한 호출은 전부 반영되거나 전부 거절
 * 한계: PGlite는 단일 연결이라 다중 연결 동시성은 증명하지 않는다. auth.role()은 스탠드인에 없어 시험이 JWT claim으로 정의한다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { MemoryStore } from "@/server/dev-docs/store";
import {
  claimRequest,
  completeRequest,
  createRequest,
  createTask,
  decideApproval,
  getRequest,
  getTask,
  setDeploy,
  transitionTask,
  type Ctx,
} from "@/server/dev-docs/service";
import { SupabaseStore } from "@/server/dev-docs/supabase-store";
import { openDb, type Db } from "../distribution-server/pglite-harness";

const PROJECT = process.env.PGLITE_PROJECT;
const U = {
  a: "00000000-0000-4000-8000-00000000d0a1", // 관리자 + 구성원
  b: "00000000-0000-4000-8000-00000000d0b2", // 관리자, 비구성원
  m: "00000000-0000-4000-8000-00000000d0c3", // 구성원, 비관리자
  p: "00000000-0000-4000-8000-00000000d0d4", // 관리자 + 구성원, 승인 전(pending)
  r: "00000000-0000-4000-8000-00000000d0e5", // 관리자 + 구성원, 반려(rejected)
  s: "00000000-0000-4000-8000-00000000d0f6", // 관리자 + 구성원, 정지(suspended)
};
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const PID = "vibe";
const PROJECT_DOC = {
  id: PID,
  name: "VIBE",
  roles: [
    { id: "CC-FRONT-01", label: "Front", scope: "프런트" },
    { id: "CC-TESTER-01", label: "Tester", scope: "검수" },
    { id: "CX-MASTER-01", label: "Master", scope: "총괄" },
  ],
  programs: [{ id: "dev-docs", label: "개발 문서 관리" }],
  memberIds: [U.a, U.m, U.p, U.r, U.s],
};

type Role = "authenticated" | "service_role" | "anon";
let db: Db;
let queue: Promise<unknown> = Promise.resolve();

/** 역할·JWT claim을 건 한 트랜잭션(PGlite 단일 연결이라 직렬화). */
function tx<T>(role: Role, sub: string | null, fn: () => Promise<T>): Promise<T> {
  const next = queue
    .catch(() => undefined)
    .then(async () => {
      await db.exec("begin");
      try {
        if (sub) await db.query("select set_config('request.jwt.claim.sub', $1, true)", [sub]);
        await db.query("select set_config('request.jwt.claim.role', $1, true)", [role]);
        await db.exec(`set local role ${role}`);
        const out = await fn();
        await db.exec("commit");
        return out;
      } catch (e) {
        await db.exec("rollback");
        throw e;
      }
    });
  queue = next;
  return next;
}

/** SupabaseStore가 쓰는 만큼만 흉내 낸 클라이언트(from·select·eq·order·limit·maybeSingle·rpc). */
function clientOf(role: Role, sub: string | null): SupabaseClient {
  const from = (table: string) => {
    if (!/^dev_[a-z_]+$/.test(table)) throw new Error("bad table");
    let cols = "*";
    const filters: [string, unknown][] = [];
    let order: [string, boolean] | null = null;
    let lim: number | null = null;
    let single = false;
    const exec = async () => {
      const params: unknown[] = [];
      const where = filters.map(([c, v]) => {
        params.push(v);
        return `${c}::text = $${params.length}`;
      });
      const sql = `select ${cols} from public.${table}${where.length ? ` where ${where.join(" and ")}` : ""}${order ? ` order by ${order[0]} ${order[1] ? "asc" : "desc"}` : ""}${lim ? ` limit ${lim}` : ""}`;
      try {
        const r = await tx(role, sub, () => db.query(sql, params));
        return { data: single ? (r.rows[0] ?? null) : r.rows, error: null };
      } catch (e) {
        return { data: null, error: { message: (e as Error).message } };
      }
    };
    const b = {
      select(c: string) {
        if (!/^[a-z_, ]+$/.test(c)) throw new Error("bad cols");
        cols = c;
        return b;
      },
      eq(c: string, v: unknown) {
        if (!/^[a-z_]+$/.test(c)) throw new Error("bad col");
        filters.push([c, v]);
        return b;
      },
      order(c: string, o: { ascending: boolean }) {
        order = [c, o.ascending];
        return b;
      },
      limit(n: number) {
        lim = n;
        return b;
      },
      maybeSingle() {
        single = true;
        return b;
      },
      then<A, B>(res: (v: Awaited<ReturnType<typeof exec>>) => A, rej?: (e: unknown) => B) {
        return exec().then(res, rej);
      },
    };
    return b;
  };
  const rpc = async (fn: string, params: { p_project_id: string; p_ops: unknown }) => {
    if (fn !== "dev_docs_commit") throw new Error("bad fn");
    const r = await raw(role, sub, params.p_project_id, params.p_ops);
    return r.ok ? { data: null, error: null } : { data: null, error: { message: r.message } };
  };
  return { from, rpc } as unknown as SupabaseClient;
}

/** 화면을 거치지 않은 PostgREST 직접 호출과 같은 경로. ops는 JSON 그대로 넘긴다. */
async function raw(role: Role, sub: string | null, projectId: string, ops: unknown): Promise<{ ok: boolean; message: string; code: string }> {
  try {
    await tx(role, sub, () => db.query("select public.dev_docs_commit($1::text, $2::jsonb)", [projectId, JSON.stringify(ops)]));
    return { ok: true, message: "", code: "" };
  } catch (e) {
    const err = e as { message?: string; code?: string };
    return { ok: false, message: err.message ?? "", code: err.code ?? "" };
  }
}
const asA = (ops: unknown, pid = PID) => raw("authenticated", U.a, pid, ops);

async function owner<T = Record<string, unknown>>(sql: string, p: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, p)).rows as T[];
}
const taskRow = async (id: string) => (await owner<{ status: string; version: number; doc: Record<string, unknown> }>("select status, version, doc from public.dev_tasks where project_id = $1 and id = $2", [PID, id]))[0];
const eventsOf = async (entity: string, id: string) =>
  (await owner<{ doc: Record<string, unknown>; at: Date }>("select doc, at from public.dev_events where project_id = $1 and entity = $2 and entity_id = $3 order by at, id", [PID, entity, id])).map((r) => r.doc);

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const key = (s: string) => `key-${s}-${String(++n).padStart(4, "0")}`;
const ev = (entity: "task" | "request", entityId: string, action: string, extra: Record<string, unknown> = {}) => ({
  kind: "insert_event",
  event: { id: uuid(), projectId: PID, entity, entityId, action, from: null, to: null, actor: "x", note: "", idempotencyKey: key(action), at: "2001-01-01T00:00:00.000Z", ...extra },
});
const baseTask = (id: string, extra: Record<string, unknown> = {}) => ({
  id, projectId: PID, title: `작업 ${id}`, program: "dev-docs", role: "CC-FRONT-01", session: "", status: "planned", approval: "not_required",
  priority: "normal", dependsOn: [], scope: "", acceptance: "", nextStep: "", blockedReason: "", resumeCondition: "", resultLinks: [],
  reviewer: "", completedAt: null, deploy: "not_applicable", deployRef: "", version: 1, createdAt: "2001-01-01T00:00:00.000Z", updatedAt: "2001-01-01T00:00:00.000Z", ...extra,
});

const svcCtx = (actor = "CC-FRONT-01"): Ctx => ({ store: new SupabaseStore(clientOf("service_role", null)), projectId: PID, actor });
// 화면 Server Action은 actor=viewer.userId를 넘긴다. 여기서는 일부러 다른 값을 넘겨 DB가 auth.uid()로 덮는지 본다.
const webCtx = (actor = "CX-MASTER-01"): Ctx => ({ store: new SupabaseStore(clientOf("authenticated", U.a)), projectId: PID, actor });

describe.skipIf(!PROJECT)("dev_docs_commit DB 경계(PGlite)", () => {
  beforeAll(async () => {
    ({ db } = await openDb(PROJECT!, [U.a, U.b, U.m, U.p, U.r, U.s], [U.p], [U.a, U.b, U.p, U.r, U.s]));
    await db.query("update public.profiles set approval_status = 'rejected' where id = $1", [U.r]);
    await db.query("update public.profiles set approval_status = 'suspended' where id = $1", [U.s]);
    // 스탠드인에는 auth.role()이 없다. Supabase처럼 JWT role claim을 읽는 함수로 정의한다.
    await db.exec(`create or replace function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role', true), '') $$;
      grant execute on function auth.role() to anon, authenticated, service_role, supa_owner;`);
    await svcCtx().store.commit(PID, [{ kind: "upsert_project", project: PROJECT_DOC }]);
  }, 120_000);

  describe("① 서비스 계층 정상 흐름", () => {
    it("CLI(service_role): 등록 → 승인 요청 → 승인 → 착수 → 검수 → 완료 → 배포. 기록자는 역할 ID, 시각은 서버 값", async () => {
      const ctx = svcCtx();
      expect((await createTask(ctx, { id: "T-SVC", title: "서비스 흐름", program: "dev-docs", role: "CC-FRONT-01", needsApproval: true }, key("c"))).value.status).toBe("planned");
      const aw = await transitionTask(ctx, "T-SVC", 1, { to: "awaiting_approval" }, key("aw"));
      expect(aw.value).toMatchObject({ status: "awaiting_approval", approval: "pending", version: 2 });
      const req = (await ctx.store.listRequests(PID)).find((r) => r.taskId === "T-SVC" && r.type === "approval")!;
      expect(req).toMatchObject({ status: "open", requester: "CC-FRONT-01" });
      const dec = await decideApproval(ctx, req.id, 1, "approved", "", key("dec"));
      expect(dec.value).toMatchObject({ status: "done", decision: "approved", handler: "CC-FRONT-01" });
      expect(await getTask(ctx, "T-SVC")).toMatchObject({ status: "planned", approval: "approved", version: 3 });
      await transitionTask(ctx, "T-SVC", 3, { to: "in_progress" }, key("ip"));
      await transitionTask(ctx, "T-SVC", 4, { to: "in_review", resultLinks: ["handoff/r.md"] }, key("ir"));
      const done = await transitionTask(ctx, "T-SVC", 5, { to: "done", reviewer: "CC-TESTER-01" }, key("dn"));
      expect(done.value).toMatchObject({ status: "done", reviewer: "CC-TESTER-01", resultLinks: ["handoff/r.md"], version: 6 });
      expect(done.value.completedAt).toMatch(ISO);
      const dep = await setDeploy(ctx, "T-SVC", 6, "deployed", "dpl_123", key("dp"));
      expect(dep.value).toMatchObject({ deploy: "deployed", deployRef: "dpl_123", version: 7 });

      const evs = await eventsOf("task", "T-SVC");
      expect(evs.map((e) => [e.action, e.from, e.to])).toEqual([
        ["create", null, "planned"],
        ["transition", "planned", "awaiting_approval"],
        ["approval", "awaiting_approval", "planned"],
        ["transition", "planned", "in_progress"],
        ["transition", "in_progress", "in_review"],
        ["transition", "in_review", "done"],
        ["deploy", "not_applicable", "deployed"],
      ]);
      expect(new Set(evs.map((e) => e.actor))).toEqual(new Set(["CC-FRONT-01"]));
      for (const e of evs) expect(e.at).toMatch(ISO);
    });

    it("화면(authenticated): 요청 등록·맡기·완료 — 기록자·요청자·담당자는 넘긴 값이 아니라 auth.uid()", async () => {
      const ctx = webCtx("CX-MASTER-01");
      const c = await createRequest(ctx, { type: "role_memo", title: "메모", body: "본문", targetRole: "CC-FRONT-01" }, key("rq"));
      expect(c.value).toMatchObject({ status: "open", requester: U.a });
      const again = await createRequest(ctx, { type: "role_memo", title: "메모", body: "본문", targetRole: "CC-FRONT-01" }, c.value.idempotencyKey);
      expect(again).toMatchObject({ replayed: true, value: { id: c.value.id } });
      await claimRequest(ctx, c.value.id, 1, key("cl"));
      const done = await completeRequest(ctx, c.value.id, 2, "커밋 abc1234", key("cp"));
      expect(done.value).toMatchObject({ status: "done", handler: U.a, resultEvidence: "커밋 abc1234", version: 3 });
      expect(done.value.handledAt).toMatch(ISO);
      const evs = await eventsOf("request", c.value.id);
      expect(evs.map((e) => [e.action, e.from, e.to, e.actor])).toEqual([
        ["create", null, "open", U.a],
        ["claim", "open", "claimed", U.a],
        ["complete", "claimed", "done", U.a],
      ]);
    });

    it("화면(authenticated): 승인 요청 반려 → 작업은 예정(반려됨)", async () => {
      const ctx = webCtx();
      await createTask(ctx, { id: "T-REJ", title: "반려", program: "dev-docs", role: "CC-FRONT-01", needsApproval: true }, key("c"));
      await transitionTask(ctx, "T-REJ", 1, { to: "awaiting_approval" }, key("aw"));
      const req = (await ctx.store.listRequests(PID)).find((r) => r.taskId === "T-REJ")!;
      await decideApproval(ctx, req.id, 1, "rejected", "범위 과다", key("rj"));
      expect(await getTask(ctx, "T-REJ")).toMatchObject({ status: "planned", approval: "rejected", blockedReason: "범위 과다" });
      expect(await getRequest(ctx, req.id)).toMatchObject({ status: "rejected", decision: "rejected", handler: U.a });
    });

    it("메모리 저장소와 같은 결과 모양(서비스 계약 정렬): 완료 작업의 필드 목록이 같다", async () => {
      const mem = new MemoryStore();
      await mem.commit(PID, [{ kind: "upsert_project", project: PROJECT_DOC }]);
      const mctx: Ctx = { store: mem, projectId: PID, actor: "CC-FRONT-01" };
      await createTask(mctx, { id: "T-SVC", title: "서비스 흐름", program: "dev-docs", role: "CC-FRONT-01" }, key("m"));
      const fromDb = await getTask(svcCtx(), "T-SVC");
      expect(Object.keys(fromDb).sort()).toEqual(Object.keys(await getTask(mctx, "T-SVC")).sort());
    });
  });

  describe("② 직접 호출 우회 거절", () => {
    beforeAll(async () => {
      const ctx = webCtx();
      await createTask(ctx, { id: "T-BYP", title: "우회", program: "dev-docs", role: "CC-FRONT-01" }, key("c"));
      await createTask(ctx, { id: "T-APR", title: "승인 필요", program: "dev-docs", role: "CC-FRONT-01", needsApproval: true }, key("c"));
    });

    it("처음부터 완료 상태로 등록할 수 없다", async () => {
      const r = await asA([{ kind: "insert_task", task: baseTask("T-FAKE", { status: "done", reviewer: "me", resultLinks: ["x"] }) }, ev("task", "T-FAKE", "create")]);
      expect(r.message).toContain("dev_docs:invalid");
      expect(await taskRow("T-FAKE")).toBeUndefined();
    });

    it("상태 건너뛰기(예정 → 완료)를 거절한다", async () => {
      const r = await asA([{ kind: "update_task", id: "T-BYP", expectedVersion: 1, patch: { status: "done", reviewer: "me", resultLinks: ["x"] } }, ev("task", "T-BYP", "transition")]);
      expect(r.message).toContain("dev_docs:invalid");
    });

    it("승인되지 않은 작업(승인 대기)은 착수할 수 없다", async () => {
      const r = await asA([{ kind: "update_task", id: "T-APR", expectedVersion: 1, patch: { status: "in_progress", blockedReason: "", resumeCondition: "" } }, ev("task", "T-APR", "transition")]);
      expect(r.message).toContain("dev_docs:invalid");
    });

    it("승인 대기 전환에는 같은 호출의 승인 요청이 필요하다", async () => {
      const r = await asA([{ kind: "update_task", id: "T-APR", expectedVersion: 1, patch: { status: "awaiting_approval", approval: "pending" } }, ev("task", "T-APR", "transition")]);
      expect(r.message).toContain("dev_docs:invalid");
    });

    it("승인 결정 없이 스스로 승인(승인 대기 → 예정·승인됨)할 수 없다", async () => {
      await transitionTask(webCtx(), "T-APR", 1, { to: "awaiting_approval" }, key("aw"));
      const r = await asA([{ kind: "update_task", id: "T-APR", expectedVersion: 2, patch: { status: "planned", approval: "approved", blockedReason: "" } }, ev("task", "T-APR", "approval")]);
      expect(r.message).toContain("dev_docs:invalid");
      expect((await taskRow("T-APR"))!.status).toBe("awaiting_approval");
    });

    it("완료에는 판정자와 검수 근거가 필요하다", async () => {
      const ctx = webCtx();
      await transitionTask(ctx, "T-BYP", 1, { to: "in_progress" }, key("ip"));
      await transitionTask(ctx, "T-BYP", 2, { to: "in_review" }, key("ir"));
      const noReviewer = await asA([{ kind: "update_task", id: "T-BYP", expectedVersion: 3, patch: { status: "done", reviewer: " ", resultLinks: ["x"] } }, ev("task", "T-BYP", "transition")]);
      const noLinks = await asA([{ kind: "update_task", id: "T-BYP", expectedVersion: 3, patch: { status: "done", reviewer: "me", resultLinks: [] } }, ev("task", "T-BYP", "transition")]);
      expect(noReviewer.message).toContain("dev_docs:invalid");
      expect(noLinks.message).toContain("dev_docs:invalid");
    });

    it("배포 완료에는 배포 식별자가 필요하다", async () => {
      const r = await asA([{ kind: "update_task", id: "T-BYP", expectedVersion: 3, patch: { deploy: "deployed", deployRef: "  " } }, ev("task", "T-BYP", "deploy")]);
      expect(r.message).toContain("dev_docs:invalid");
    });

    it("허용되지 않은 키(버전·프로젝트 등)를 patch로 바꿀 수 없다", async () => {
      const a = await asA([{ kind: "update_task", id: "T-BYP", expectedVersion: 3, patch: { status: "in_progress", blockedReason: "", resumeCondition: "", version: 99 } }, ev("task", "T-BYP", "transition")]);
      const b = await asA([{ kind: "update_task", id: "T-BYP", expectedVersion: 3, patch: { deploy: "local_only", deployRef: "", projectId: "other" } }, ev("task", "T-BYP", "deploy")]);
      expect(a.message).toContain("dev_docs:invalid");
      expect(b.message).toContain("dev_docs:invalid");
    });

    it("처리 기록 없는 변경은 거절하고 아무것도 바꾸지 않는다", async () => {
      const r = await asA([{ kind: "update_task", id: "T-BYP", expectedVersion: 3, patch: { status: "in_progress", blockedReason: "", resumeCondition: "" } }]);
      expect(r.message).toContain("dev_docs:invalid");
      expect(await taskRow("T-BYP")).toMatchObject({ status: "in_review", version: 3 });
    });

    it("바꾸지 않은 대상에 처리 기록만 남길 수 없다(가짜 승인 기록)", async () => {
      const r = await asA([ev("task", "T-BYP", "approved", { from: "awaiting_approval", to: "planned" })]);
      expect(r.message).toContain("dev_docs:invalid");
    });

    it("처리 기록의 기록자·시각·from/to는 넘긴 값이 아니라 서버 값으로 남는다", async () => {
      const before = Date.now();
      const r = await asA([
        { kind: "update_task", id: "T-BYP", expectedVersion: 3, patch: { status: "in_progress", blockedReason: "", resumeCondition: "", updatedAt: "2001-01-01T00:00:00.000Z" } },
        ev("task", "T-BYP", "transition", { actor: "CX-MASTER-01", from: "done", to: "done", at: "2001-01-01T00:00:00.000Z" }),
      ]);
      expect(r).toMatchObject({ ok: true });
      const last = (await eventsOf("task", "T-BYP")).at(-1)!;
      expect(last).toMatchObject({ actor: U.a, from: "in_review", to: "in_progress" });
      expect(Date.parse(String(last.at))).toBeGreaterThanOrEqual(before - 60_000);
      expect(String((await taskRow("T-BYP"))!.doc.updatedAt)).not.toMatch(/^2001/);
    });

    it("요청: 완료 상태로 등록·근거 없는 완료·결정 없는 승인을 거절하고, 요청자는 auth.uid()로 남는다", async () => {
      const id = "REQ-20261130-byp00001";
      const req = { id, projectId: PID, taskId: null, type: "admin_action", title: "직접 실행", body: "", requester: "CX-MASTER-01", targetRole: "admin", scope: "", status: "open", decision: null, handler: "", handledAt: null, nextCheck: "", resultEvidence: "", proposal: null, idempotencyKey: key("rq"), version: 1, createdAt: "2001-01-01T00:00:00.000Z", updatedAt: "2001-01-01T00:00:00.000Z" };
      const doneAtInsert = await asA([{ kind: "insert_request", request: { ...req, id: "REQ-20261130-byp00002", idempotencyKey: key("rq"), status: "done", resultEvidence: "x" } }, ev("request", "REQ-20261130-byp00002", "create")]);
      expect(doneAtInsert.message).toContain("dev_docs:invalid");
      expect(await asA([{ kind: "insert_request", request: req }, ev("request", id, "create", { idempotencyKey: null })])).toMatchObject({ ok: true });
      expect((await owner<{ doc: { requester: string } }>("select doc from public.dev_requests where id = $1", [id]))[0]!.doc.requester).toBe(U.a);
      const noEvidence = await asA([{ kind: "update_request", id, expectedVersion: 1, patch: { status: "done", handler: "x", handledAt: null, resultEvidence: " " } }, ev("request", id, "complete")]);
      expect(noEvidence.message).toContain("dev_docs:invalid");
      const apr = (await webCtx().store.listRequests(PID)).find((r) => r.taskId === "T-APR" && r.status === "open")!;
      const noDecision = await asA([{ kind: "update_request", id: apr.id, expectedVersion: apr.version, patch: { status: "done", handler: "x", resultEvidence: "" } }, ev("request", apr.id, "approved")]);
      expect(noDecision.message).toContain("dev_docs:invalid");
    });

    it("낡은 기대 버전은 버전 충돌로 거절한다(낙관적 버전 확인 유지)", async () => {
      const r = await asA([{ kind: "update_task", id: "T-BYP", expectedVersion: 1, patch: { status: "blocked", blockedReason: "a", resumeCondition: "b" } }, ev("task", "T-BYP", "transition")]);
      expect(r.message).toContain("dev_docs:version_conflict");
    });
  });

  describe("③ 형식 오류·원자성·권한", () => {
    const malformed: [string, unknown][] = [
      ["ops가 배열이 아님", { kind: "insert_task" }],
      ["빈 배열", []],
      ["op가 객체가 아님", [42]],
      ["알 수 없는 kind", [{ kind: "drop_table" }]],
      ["기대 버전이 문자열", [{ kind: "update_task", id: "T-BYP", expectedVersion: "4", patch: { deploy: "local_only", deployRef: "" } }]],
      ["기대 버전 없음", [{ kind: "update_task", id: "T-BYP", patch: { deploy: "local_only", deployRef: "" } }]],
      ["patch 없음", [{ kind: "update_task", id: "T-BYP", expectedVersion: 4 }]],
      ["기록 id가 uuid가 아님", [{ kind: "update_task", id: "T-BYP", expectedVersion: 4, patch: { deploy: "local_only", deployRef: "" } }, { ...ev("task", "T-BYP", "deploy"), event: { ...ev("task", "T-BYP", "deploy").event, id: "not-a-uuid" } }]],
      ["ops 21개", Array.from({ length: 21 }, () => ({ kind: "insert_event" }))],
      ["제목이 문자열이 아님", [{ kind: "insert_task", task: baseTask("T-NUM", { title: 7 }) }, ev("task", "T-NUM", "create")]],
    ];
    it.each(malformed)("%s → dev_docs:invalid(P0001), 원시 SQL 오류 아님", async (_label, ops) => {
      const r = await asA(ops);
      expect(r.ok).toBe(false);
      expect(r.message).toContain("dev_docs:invalid");
      expect(r.code).toBe("P0001");
    });

    it("한 호출의 앞 op가 유효해도 뒤 op가 틀리면 전부 되돌린다", async () => {
      const r = await asA([
        { kind: "insert_task", task: baseTask("T-ATOM") },
        ev("task", "T-ATOM", "create"),
        { kind: "update_task", id: "T-BYP", expectedVersion: 4, patch: { status: "done", reviewer: "me", resultLinks: ["x"] } },
        ev("task", "T-BYP", "transition"),
      ]);
      expect(r.message).toContain("dev_docs:invalid");
      expect(await taskRow("T-ATOM")).toBeUndefined();
      expect(await eventsOf("task", "T-ATOM")).toEqual([]);
    });

    it("비구성원 관리자·비관리자 구성원은 forbidden, 비로그인은 실행 권한 없음, 로그인 사용자의 프로젝트 등록은 forbidden", async () => {
      const ops = [{ kind: "insert_task", task: baseTask("T-AUTH") }, ev("task", "T-AUTH", "create")];
      expect((await raw("authenticated", U.b, PID, ops)).message).toContain("dev_docs:forbidden");
      expect((await raw("authenticated", U.m, PID, ops)).message).toContain("dev_docs:forbidden");
      expect((await raw("anon", null, PID, ops)).code).toBe("42501");
      expect((await asA([{ kind: "upsert_project", project: PROJECT_DOC }])).message).toContain("dev_docs:forbidden");
      expect(await taskRow("T-AUTH")).toBeUndefined();
    });

    it("승인 전·반려·정지 관리자 구성원: 쓰기는 forbidden, 읽기(RLS)는 0행. 승인 관리자 구성원은 같은 읽기에서 행이 보인다", async () => {
      const ops = [{ kind: "insert_task", task: baseTask("T-UNAPPR") }, ev("task", "T-UNAPPR", "create")];
      const count = (sub: string, table: string) =>
        tx("authenticated", sub, async () => Number(((await db.query(`select count(*)::int as n from public.${table}`)).rows[0] as { n: number }).n));
      for (const sub of [U.p, U.r, U.s]) {
        expect((await raw("authenticated", sub, PID, ops)).message).toContain("dev_docs:forbidden");
        for (const t of ["dev_projects", "dev_project_members", "dev_tasks", "dev_requests", "dev_events"]) expect(await count(sub, t), `${sub} ${t}`).toBe(0);
      }
      expect(await taskRow("T-UNAPPR")).toBeUndefined();
      expect(await count(U.a, "dev_projects")).toBe(1);
      expect(await count(U.a, "dev_project_members")).toBe(1);
      expect(await count(U.a, "dev_tasks")).toBeGreaterThan(0);
    });

    it("service_role 프로젝트 등록은 호출 프로젝트와 id가 같아야 한다", async () => {
      const r = await raw("service_role", null, PID, [{ kind: "upsert_project", project: { ...PROJECT_DOC, id: "other" } }]);
      expect(r.message).toContain("dev_docs:invalid");
    });

    it("구성원 id 형식 오류는 원시 오류가 아니라 dev_docs:invalid", async () => {
      const r = await raw("service_role", null, PID, [{ kind: "upsert_project", project: { ...PROJECT_DOC, memberIds: ["not-a-uuid"] } }]);
      expect(r.message).toContain("dev_docs:invalid");
      expect(r.code).toBe("P0001");
    });
  });
});
