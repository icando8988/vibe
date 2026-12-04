/**
 * HOME-08 B2 관리자 서버 액션 — 로그인 세션 client만, 승인된 관리자만, 성공은 이동·실패는 안내 상태.
 * viewer·Supabase client는 가짜. 실제 DB·외부 호출 없음.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type V = { kind: "anonymous"; reason: "auth_not_configured" | "not_signed_in" } | { kind: "member"; userId: string; approval: string; roles: string[] };
let viewer: V = { kind: "member", userId: "u1", approval: "approved", roles: ["member", "admin"] };
let rpcResult: { data: unknown; error: unknown } = { data: { changed: true }, error: null };
let clientReady = true;
const calls: Array<[string, unknown]> = [];
const revalidated: string[] = [];
let serviceClientUsed = 0;

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/viewer", () => ({ getViewer: async () => viewer }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => (clientReady ? { rpc: async (fn: string, p: unknown) => (calls.push([fn, p]), rpcResult) } : null),
}));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseServiceClient: () => (serviceClientUsed++, null) }));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => revalidated.push(p) }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); } }));

const A = await import("@/app/admin/training/actions");
const { INITIAL_TRAINING_FORM_STATE } = await import("@/server/training/admin-core");
const { getTrainingAdminOverview } = await import("@/server/training/admin");

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const ID = "7cb0bf84-35a1-4899-b32e-6c6428e69683";
const DG = "b".repeat(64);
const yesterdayKst = () => new Date(Date.now() + 9 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);

const CASES = [
  ["setTrainingEntryAction", "training_admin_set_entry", () => fd({ date: yesterdayKst(), kind: "distance", km: "38.5", expectedSeq: "" })],
  ["clearTrainingEntryAction", "training_admin_clear_entry", () => fd({ date: yesterdayKst(), expectedSeq: "2", reason: "잘못 입력" })],
  ["setTrainingStartDateAction", "training_admin_set_start_date", () => fd({ startDate: "", expectedVersion: "1" })],
  ["approveTrainingSnapshotAction", "training_admin_approve", () => fd({ snapshotId: ID, digest: DG, confirmApprove: "on" })],
  ["rejectTrainingSnapshotAction", "training_admin_reject", () => fd({ snapshotId: ID, reason: "숫자 확인" })],
  ["withdrawTrainingAction", "training_admin_withdraw", () => fd({ reason: "잠시 내림", confirmWithdraw: "on" })],
  ["republishTrainingAction", "training_admin_republish", () => fd({})],
] as const;

beforeEach(() => {
  viewer = { kind: "member", userId: "u1", approval: "approved", roles: ["member", "admin"] };
  rpcResult = { data: { changed: true }, error: null };
  clientReady = true;
  calls.length = 0;
  revalidated.length = 0;
  serviceClientUsed = 0;
});

describe("관리자 서버 액션", () => {
  it.each(CASES)("%s: 승인된 관리자 성공 → %s 한 번, 두 경로 갱신, saved로 이동", async (name, rpc, mk) => {
    await expect(A[name](INITIAL_TRAINING_FORM_STATE, mk())).rejects.toThrow("REDIRECT /admin/training?notice=saved");
    expect(calls.map((c) => c[0])).toEqual([rpc]);
    expect(revalidated).toEqual(["/admin/training", "/"]);
    expect(serviceClientUsed).toBe(0);
  });

  it("바뀐 것 없음(changed=false)은 unchanged로 이동", async () => {
    rpcResult = { data: { changed: false, seq: 3 }, error: null };
    await expect(A.setTrainingEntryAction(INITIAL_TRAINING_FORM_STATE, CASES[0][2]())).rejects.toThrow("notice=unchanged");
  });

  it.each([
    ["승인 대기 관리자", { kind: "member", userId: "u2", approval: "pending", roles: ["member", "admin"] } as V, "denied"],
    ["정지된 관리자", { kind: "member", userId: "u2", approval: "suspended", roles: ["member", "admin"] } as V, "denied"],
    ["관리자 아닌 승인 회원", { kind: "member", userId: "u3", approval: "approved", roles: ["member"] } as V, "denied"],
    ["로그인 안 함", { kind: "anonymous", reason: "not_signed_in" } as V, "denied"],
    ["인증 설정 없음", { kind: "anonymous", reason: "auth_not_configured" } as V, "not_ready"],
  ])("%s는 RPC 없이 %s", async (_l, v, notice) => {
    viewer = v;
    for (const [name, , mk] of CASES) {
      const s = await A[name](INITIAL_TRAINING_FORM_STATE, mk());
      expect(s.notice, name).toBe(notice);
    }
    expect(calls).toEqual([]);
    expect(revalidated).toEqual([]);
  });

  it("로그인 세션 client가 없으면 not_ready", async () => {
    clientReady = false;
    expect((await A.approveTrainingSnapshotAction(INITIAL_TRAINING_FORM_STATE, CASES[3][2]())).notice).toBe("not_ready");
  });

  it("DB 오류는 이동 없이 안내 상태, seq가 1씩 오른다", async () => {
    rpcResult = { data: null, error: { code: "40001", message: "DIGEST_MISMATCH" } };
    const s1 = await A.approveTrainingSnapshotAction(INITIAL_TRAINING_FORM_STATE, CASES[3][2]());
    expect(s1).toEqual({ notice: "digest_mismatch", fields: [], seq: 1 });
    const s2 = await A.approveTrainingSnapshotAction(s1, CASES[3][2]());
    expect(s2.seq).toBe(2);
    expect(revalidated).toEqual([]);
  });

  it("양식 오류는 RPC 없이 문제 칸을 알려 준다", async () => {
    const s = await A.withdrawTrainingAction(INITIAL_TRAINING_FORM_STATE, fd({ reason: "x" }));
    expect(s).toEqual({ notice: "confirm_required", fields: ["confirmWithdraw"], seq: 1 });
    expect(calls).toEqual([]);
  });
});

describe("getTrainingAdminOverview", () => {
  it("승인 관리자만 읽고, 회원은 RPC 없이 denied", async () => {
    rpcResult = { data: null, error: null };
    expect((await getTrainingAdminOverview()).status).toBe("error");
    expect(calls).toEqual([["training_admin_overview", { p_days: 62 }]]);
    calls.length = 0;
    viewer = { kind: "member", userId: "u3", approval: "approved", roles: ["member"] };
    expect((await getTrainingAdminOverview()).status).toBe("denied");
    expect(calls).toEqual([]);
    expect(serviceClientUsed).toBe(0);
  });
});
