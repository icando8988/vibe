import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { summarize, filterTasks, TAB_STATUSES, type Project } from "@/server/dev-docs/model";
import { canDecideApproval, cliInbox } from "@/server/dev-docs/inbox";
import { MemoryStore } from "@/server/dev-docs/store";
import {
  applyProposal,
  claimRequest,
  completeRequest,
  createRequest,
  createTask,
  decideApproval,
  getTask,
  setDeploy,
  transitionTask,
  type Ctx,
  type DocIo,
} from "@/server/dev-docs/service";

const PROJECT: Project = {
  id: "vibe",
  name: "VIBE",
  roles: [
    { id: "CC-FRONT-01", label: "Front", scope: "프런트" },
    { id: "CC-TESTER-01", label: "Tester", scope: "검수" },
  ],
  programs: [{ id: "dev-docs", label: "개발 문서 관리" }],
  memberIds: ["admin-1"],
};
const OTHER: Project = { ...PROJECT, id: "other", name: "다른 프로젝트", memberIds: ["admin-2"] };

async function setup() {
  const store = new MemoryStore();
  await store.commit("vibe", [{ kind: "upsert_project", project: PROJECT }]);
  await store.commit("other", [{ kind: "upsert_project", project: OTHER }]);
  let t = Date.parse("2026-11-29T09:00:00Z");
  const ctx: Ctx = { store, projectId: "vibe", actor: "admin-1", now: () => new Date((t += 60_000)) };
  return { store, ctx };
}
const key = (s: string) => `key-${s}-0000`;

describe("작업 흐름: 예정 → 승인 대기 → 승인 → 진행 중 → 검수 대기 → 완료", () => {
  it("같은 승인 요청을 중복 등록하지 않고, 승인 뒤 담당자의 CLI 작업함에 표시한다", async () => {
    const { store, ctx } = await setup();
    const role = "CC-FRONT-01";
    const taskId = "T-CLI";
    await createTask(ctx, { id: taskId, title: "CLI 시험", program: "dev-docs", role, needsApproval: true }, key("cli-task"));
    const input = { type: "approval" as const, taskId, title: "CLI 승인", body: "범위", targetRole: "admin" };
    const snapshot = async (as: string) => cliInbox(as, await store.listTasks("vibe"), await store.listRequests("vibe"));
    const results = await Promise.allSettled([
      createRequest(ctx, input, key("cli-a")),
      createRequest(ctx, input, key("cli-b")),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const requests = await store.listRequests("vibe");
    expect(requests).toHaveLength(1);
    const req = requests[0]!;
    expect(canDecideApproval(req, await getTask(ctx, taskId))).toBe(true);
    expect(await snapshot(role)).toEqual([]);

    await decideApproval(ctx, req.id, req.version, "approved", "", key("cli-accept"));
    const task = await getTask(ctx, taskId);
    expect(await snapshot(role)).toEqual([{ kind: "approved_task", id: taskId, version: task.version, title: task.title }]);
    expect(await snapshot("CC-TESTER-01")).toEqual([]);
    expect(cliInbox(role, [{ ...task, dependsOn: ["unfinished"] }], [])).toEqual([]);
    await transitionTask({ ...ctx, actor: role }, taskId, task.version, { to: "in_progress" }, key("cli-start"));
    expect(await snapshot(role)).toEqual([]);
  });

  it("상태와 집계가 맞고, 완료와 배포가 따로 표시된다", async () => {
    const { store, ctx } = await setup();
    const created = await createTask(ctx, { id: "T-1", title: "시험 작업", program: "dev-docs", role: "CC-FRONT-01", needsApproval: true }, key("c"));
    expect(created.value.status).toBe("planned");

    // 승인 없이 착수 불가
    await expect(transitionTask(ctx, "T-1", 1, { to: "in_progress" }, key("x"))).rejects.toThrow(/승인되지 않은/);

    const waiting = await transitionTask(ctx, "T-1", 1, { to: "awaiting_approval" }, key("a"));
    expect(waiting.value.status).toBe("awaiting_approval");
    const reqs = await store.listRequests("vibe");
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ type: "approval", taskId: "T-1", status: "open" });

    let s = summarize(PROJECT, await store.listTasks("vibe"), reqs, new Date("2026-11-29T10:00:00Z"));
    expect(s.byStatus.awaiting_approval).toBe(1);
    expect(s.openRequests).toBe(1);

    await decideApproval(ctx, reqs[0]!.id, 1, "approved", "", key("ok"));
    const approved = await getTask(ctx, "T-1");
    expect(approved).toMatchObject({ status: "planned", approval: "approved" });

    await transitionTask(ctx, "T-1", approved.version, { to: "in_progress" }, key("p"));
    await transitionTask(ctx, "T-1", approved.version + 1, { to: "in_review", resultLinks: ["results/T-1.md"] }, key("r"));
    await expect(transitionTask(ctx, "T-1", approved.version + 2, { to: "done", reviewer: "" }, key("d0"))).rejects.toThrow(/판정자/);
    const done = await transitionTask(ctx, "T-1", approved.version + 2, { to: "done", reviewer: "CC-TESTER-01" }, key("d"));
    expect(done.value).toMatchObject({ status: "done", deploy: "not_applicable", reviewer: "CC-TESTER-01" });

    await setDeploy(ctx, "T-1", done.value.version, "undeployed", "", key("u"));
    await expect(setDeploy(ctx, "T-1", done.value.version + 1, "deployed", "", key("dp0"))).rejects.toThrow(/배포 식별자/);
    await setDeploy(ctx, "T-1", done.value.version + 1, "deployed", "dpl_test", key("dp"));

    s = summarize(PROJECT, await store.listTasks("vibe"), await store.listRequests("vibe"), new Date("2026-11-29T10:00:00Z"));
    expect(s.byStatus).toMatchObject({ planned: 0, awaiting_approval: 0, in_progress: 0, done: 1 });
    expect(s.deploy.deployed).toBe(1);
    expect(s.openRequests).toBe(0);

    const events = await store.listEvents("vibe", "task", "T-1");
    expect(events.map((e) => e.to)).toEqual(["planned", "awaiting_approval", "planned", "in_progress", "in_review", "done", "undeployed", "deployed"]);

    // 탭 필터: 완료 탭에만 나온다
    const tasks = await store.listTasks("vibe");
    expect(filterTasks(tasks, {}, TAB_STATUSES.done)).toHaveLength(1);
    expect(filterTasks(tasks, {}, TAB_STATUSES["in-progress"])).toHaveLength(0);
  });

  it("반려는 사유가 필요하고 작업은 반려 상태로 예정에 남는다", async () => {
    const { store, ctx } = await setup();
    await createTask(ctx, { id: "T-2", title: "반려 시험", program: "dev-docs", role: "CC-FRONT-01" }, key("c"));
    await transitionTask(ctx, "T-2", 1, { to: "awaiting_approval" }, key("a"));
    const req = (await store.listRequests("vibe"))[0]!;
    await expect(decideApproval(ctx, req.id, 1, "rejected", " ", key("n0"))).rejects.toThrow(/사유/);
    await decideApproval(ctx, req.id, 1, "rejected", "범위 과다", key("n"));
    expect(await getTask(ctx, "T-2")).toMatchObject({ status: "planned", approval: "rejected", blockedReason: "범위 과다" });
    await expect(transitionTask(ctx, "T-2", 3, { to: "in_progress" }, key("p"))).rejects.toThrow(/승인되지 않은/);
  });
});

describe("동시 처리·재전송", () => {
  it("같은 요청 등록을 다시 보내도 하나만 생긴다", async () => {
    const { store, ctx } = await setup();
    const input = { type: "admin_action" as const, title: "Vercel 로그인", body: "대상 앱 확인", targetRole: "admin" };
    const [a, b] = await Promise.all([createRequest(ctx, input, key("same")), createRequest(ctx, input, key("same"))]);
    expect(a.value.id).toBe(b.value.id);
    await createRequest(ctx, input, key("same"));
    expect(await store.listRequests("vibe")).toHaveLength(1);
  });

  it("두 세션이 같은 요청을 동시에 맡으면 하나만 성공하고 기록도 하나다", async () => {
    const { store, ctx } = await setup();
    const req = (await createRequest(ctx, { type: "role_memo", title: "메모", body: "b", targetRole: "CC-FRONT-01" }, key("m"))).value;
    const s1: Ctx = { ...ctx, actor: "session-A" };
    const s2: Ctx = { ...ctx, actor: "session-B" };
    const results = await Promise.allSettled([claimRequest(s1, req.id, 1, key("A")), claimRequest(s2, req.id, 1, key("B"))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const after = (await store.listRequests("vibe"))[0]!;
    expect(after.status).toBe("claimed");
    expect((await store.listEvents("vibe", "request", req.id)).filter((e) => e.action === "claim")).toHaveLength(1);
  });

  it("같은 완료 처리를 재전송하면 처리 기록이 늘지 않는다", async () => {
    const { store, ctx } = await setup();
    const req = (await createRequest(ctx, { type: "admin_action", title: "설치", body: "b", targetRole: "admin" }, key("i"))).value;
    await expect(completeRequest(ctx, req.id, 1, "", key("c0"))).rejects.toThrow(/근거/);
    const first = await completeRequest(ctx, req.id, 1, "운영 화면에서 확인", key("c1"));
    const again = await completeRequest(ctx, req.id, 1, "운영 화면에서 확인", key("c1"));
    expect(first.replayed).toBe(false);
    expect(again.replayed).toBe(true);
    expect((await store.listEvents("vibe", "request", req.id)).filter((e) => e.action === "complete")).toHaveLength(1);
    // 다른 키로 늦게 온 처리는 거절된다(이미 종결 또는 버전 충돌)
    await expect(completeRequest(ctx, req.id, 1, "x", key("c2"))).rejects.toThrow(/이미 종결|먼저 처리/);
    expect((await store.listRequests("vibe"))[0]!.resultEvidence).toBe("운영 화면에서 확인");
  });

  it("오래된 버전으로 작업을 바꾸면 거절된다", async () => {
    const { ctx } = await setup();
    await createTask(ctx, { id: "T-3", title: "버전", program: "dev-docs", role: "CC-FRONT-01" }, key("c"));
    await transitionTask(ctx, "T-3", 1, { to: "in_progress" }, key("p"));
    await expect(transitionTask(ctx, "T-3", 1, { to: "blocked", reason: "r", resumeCondition: "c" }, key("b"))).rejects.toThrow(/먼저 바뀌었/);
  });
});

describe("문서 수정안", () => {
  const sha = (t: string) => createHash("sha256").update(t).digest("hex");
  function memIo(files: Record<string, string>): DocIo {
    return {
      read: (p) => (p in files ? { text: files[p]!, hash: sha(files[p]!) } : null),
      write: (p, t) => {
        files[p] = t;
        return { hash: sha(t) };
      },
    };
  }

  it("원문이 그대로면 반영하고 근거와 함께 종결한다", async () => {
    const { ctx } = await setup();
    const files = { "docs/a.md": "원문" };
    const r = (await createRequest(ctx, { type: "doc_proposal", title: "수정", body: "", targetRole: "CC-TESTER-01", proposal: { docId: "a", path: "docs/a.md", baseHash: sha("원문"), proposedText: "수정본", memo: "" } }, key("p"))).value;
    const out = await applyProposal({ ...ctx, actor: "CC-TESTER-01" }, r.id, 1, memIo(files), "커밋 abc", key("ap"));
    expect(out.outcome).toBe("applied");
    expect(files["docs/a.md"]).toBe("수정본");
    expect(out.value.status).toBe("done");
    expect(out.value.resultEvidence).toMatch(/커밋 abc/);
  });

  it("원문이 바뀌었으면 덮어쓰지 않고 충돌로 기록한다", async () => {
    const { ctx } = await setup();
    const files = { "docs/a.md": "다른 세션이 바꾼 원문" };
    const r = (await createRequest(ctx, { type: "doc_proposal", title: "수정", body: "", targetRole: "CC-TESTER-01", proposal: { docId: "a", path: "docs/a.md", baseHash: sha("원문"), proposedText: "수정본", memo: "" } }, key("p"))).value;
    const out = await applyProposal(ctx, r.id, 1, memIo(files), "", key("ap"));
    expect(out.outcome).toBe("conflict");
    expect(files["docs/a.md"]).toBe("다른 세션이 바꾼 원문");
    expect(out.value.status).toBe("conflict");
    expect(out.value.resultEvidence).toMatch(/덮어쓰지 않았습니다/);
  });
});

describe("프로젝트 분리", () => {
  it("다른 프로젝트의 작업·요청은 조회되지 않는다", async () => {
    const { store, ctx } = await setup();
    await createTask(ctx, { id: "T-9", title: "VIBE 작업", program: "dev-docs", role: "CC-FRONT-01" }, key("c"));
    expect(await store.listTasks("other")).toHaveLength(0);
    const otherCtx: Ctx = { ...ctx, projectId: "other" };
    await expect(getTask(otherCtx, "T-9")).rejects.toThrow(/찾을 수 없습니다/);
  });
});
