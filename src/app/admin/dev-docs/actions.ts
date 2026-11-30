"use server";

/**
 * 개발 문서 관리 Server Action. 모든 동작은 첫 줄에서 관리자+구성원을 다시 확인한다.
 * 처리 후에는 같은 화면으로 redirect(새로고침해도 재제출되지 않음). 폼마다 렌더 시 만든 처리 키와 버전을 함께 보낸다.
 */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDevDocsAccess } from "@/server/dev-docs/access";
import { readGuideDoc, loadGuideIndex } from "@/server/dev-docs/guidelines";
import { DevDocsError, type DeployState, type Priority, type RequestType, type TaskTransition } from "@/server/dev-docs/model";
import {
  completeRequest,
  createRequest,
  createTask,
  decideApproval,
  rejectRequest,
  setDeploy,
  transitionTask,
  type Ctx,
} from "@/server/dev-docs/service";
import { DuplicateKeyError } from "@/server/dev-docs/store";
import { safeReturnTo } from "@/lib/domain/input";

const BASE = "/admin/dev-docs";
const s = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v : "";
};

function backUrl(f: FormData): string {
  const b = safeReturnTo(s(f, "back"), BASE);
  const pathname = new URL(b, "http://local").pathname;
  return pathname === BASE || pathname.startsWith(`${BASE}/`) ? b : BASE;
}
function withMsg(url: string, key: "ok" | "err", msg: string) {
  const u = new URL(url, "http://local");
  u.searchParams.delete("ok");
  u.searchParams.delete("err");
  u.searchParams.set(key, msg);
  return `${u.pathname}${u.search}`;
}

async function ctxFrom(f: FormData): Promise<Ctx> {
  const access = await getDevDocsAccess(s(f, "project") || null);
  if (access.kind !== "ok" || !access.store) throw new DevDocsError("forbidden", "관리자 확인이 필요합니다.");
  return { store: access.store, projectId: access.project.id, actor: access.actor };
}

async function run(f: FormData, fn: (ctx: Ctx) => Promise<string>, nextUrl?: (ctx: Ctx) => string): Promise<never> {
  let target = backUrl(f);
  try {
    const ctx = await ctxFrom(f);
    const msg = await fn(ctx);
    if (nextUrl) target = nextUrl(ctx);
    target = withMsg(target, "ok", msg);
  } catch (e) {
    const msg = e instanceof DevDocsError ? e.message : e instanceof DuplicateKeyError ? "이미 처리된 제출입니다." : "처리 중 오류가 났습니다. 새로고침 후 다시 시도해 주세요.";
    target = withMsg(target, "err", msg);
  }
  redirect(target);
}

const version = (f: FormData) => {
  const v = Number(s(f, "version"));
  if (!Number.isInteger(v) || v < 1) throw new DevDocsError("invalid", "버전 정보가 없습니다. 새로고침해 주세요.");
  return v;
};
const lines = (v: string) =>
  v
    .split(/\r?\n|,/)
    .map((x) => x.trim())
    .filter(Boolean);
const replayNote = (r: { replayed: boolean }, msg: string) => (r.replayed ? `${msg} (같은 제출이 이미 처리되어 다시 반영하지 않았습니다)` : msg);

export async function createTaskAction(f: FormData) {
  await run(f, async (ctx) => {
    const r = await createTask(
      ctx,
      {
        id: s(f, "id").trim(),
        title: s(f, "title"),
        program: s(f, "program"),
        role: s(f, "role"),
        session: s(f, "session"),
        priority: (["high", "normal", "low"].includes(s(f, "priority")) ? s(f, "priority") : "normal") as Priority,
        dependsOn: lines(s(f, "dependsOn")),
        scope: s(f, "scope"),
        acceptance: s(f, "acceptance"),
        nextStep: s(f, "nextStep"),
        needsApproval: s(f, "needsApproval") === "on",
      },
      s(f, "key"),
    );
    return replayNote(r, `작업 ${r.value.id}를 등록했습니다.`);
  });
}

export async function transitionAction(f: FormData) {
  await run(f, async (ctx) => {
    const to = s(f, "to");
    let t: TaskTransition;
    if (to === "awaiting_approval") t = { to };
    else if (to === "in_progress") t = { to };
    else if (to === "blocked") t = { to, reason: s(f, "reason"), resumeCondition: s(f, "resume") };
    else if (to === "in_review") t = { to, resultLinks: lines(s(f, "links")) };
    else if (to === "done") t = { to, reviewer: s(f, "reviewer"), resultLinks: lines(s(f, "links")) };
    else throw new DevDocsError("invalid", "알 수 없는 상태입니다.");
    const r = await transitionTask(ctx, s(f, "taskId"), version(f), t, s(f, "key"), s(f, "note"));
    return replayNote(r, `작업 ${r.value.id} 상태를 바꿨습니다.`);
  });
}

export async function deployAction(f: FormData) {
  await run(f, async (ctx) => {
    const state = s(f, "deploy") as DeployState;
    if (!["not_applicable", "local_only", "undeployed", "deployed"].includes(state)) throw new DevDocsError("invalid", "알 수 없는 배포 상태입니다.");
    const r = await setDeploy(ctx, s(f, "taskId"), version(f), state, s(f, "deployRef"), s(f, "key"));
    return replayNote(r, `작업 ${r.value.id} 배포 상태를 기록했습니다.`);
  });
}

export async function createRequestAction(f: FormData) {
  let createdId = "";
  await run(
    f,
    async (ctx) => {
      const type = s(f, "type") as RequestType;
      if (!["approval", "admin_action", "role_memo"].includes(type)) throw new DevDocsError("invalid", "알 수 없는 요청 유형입니다.");
      const r = await createRequest(
        ctx,
        {
          type,
          taskId: s(f, "taskId").trim() || null,
          title: s(f, "title"),
          body: s(f, "body"),
          targetRole: s(f, "targetRole") || "admin",
          scope: s(f, "scope"),
          nextCheck: s(f, "nextCheck"),
        },
        s(f, "key"),
      );
      createdId = r.value.id;
      return replayNote(r, `요청 ${r.value.id}를 등록했습니다.`);
    },
    () => `${BASE}/requests/${encodeURIComponent(createdId)}`,
  );
}

/** 지침 수정안: 관리자가 연 원문의 해시를 기준으로 남긴다. 반영은 담당 세션(CLI proposal-apply)이 충돌을 확인하고 한다. */
export async function proposalAction(f: FormData) {
  let createdId = "";
  await run(
    f,
    async (ctx) => {
      const idx = loadGuideIndex();
      if (!idx.ok) throw new DevDocsError("source_unavailable", idx.error);
      const entry = idx.index.entries.find((e) => e.id === s(f, "docId"));
      if (!entry) throw new DevDocsError("not_found", "색인에 없는 문서입니다.");
      const baseHash = s(f, "baseHash");
      if (!/^[0-9a-f]{64}$/.test(baseHash)) throw new DevDocsError("invalid", "원문 버전 정보가 없습니다. 문서를 다시 열어 주세요.");
      const proposedText = s(f, "proposedText");
      const current = readGuideDoc(entry.path);
      if (!current.ok) throw new DevDocsError("source_unavailable", current.error);
      if (current.hash !== baseHash) throw new DevDocsError("version_conflict", "문서가 변경됐습니다. 최신 원문을 다시 열어 주세요.");
      if (!proposedText.trim() || Buffer.byteLength(proposedText, "utf8") > 512 * 1024) {
        throw new DevDocsError("invalid", "내용을 입력해 주세요. 지침은 512KB 이하로 저장할 수 있습니다.");
      }
      if (current.text.replace(/\r\n/g, "\n") === proposedText.replace(/\r\n/g, "\n")) throw new DevDocsError("invalid", "원문과 달라진 내용이 없습니다.");
      const r = await createRequest(
        ctx,
        {
          type: "doc_proposal",
          title: s(f, "title") || `지침 수정안: ${entry.title}`,
          body: s(f, "memo"),
          targetRole: s(f, "targetRole") || entry.owner || "CX-MASTER-01",
          scope: entry.path,
          proposal: { docId: entry.id, path: entry.path, baseHash, proposedText, memo: s(f, "memo") },
        },
        s(f, "key"),
      );
      createdId = r.value.id;
      return replayNote(r, `수정안 ${r.value.id}를 등록했습니다. 담당 세션이 원문 버전을 확인해 반영합니다.`);
    },
    () => `${BASE}/requests/${encodeURIComponent(createdId)}`,
  );
}

export async function decideAction(f: FormData) {
  await run(f, async (ctx) => {
    const decision = s(f, "decision");
    if (decision !== "approved" && decision !== "rejected") throw new DevDocsError("invalid", "승인 또는 반려를 선택해 주세요.");
    const r = await decideApproval(ctx, s(f, "requestId"), version(f), decision, s(f, "reason"), s(f, "key"));
    revalidatePath(BASE, "layout");
    return replayNote(r, decision === "approved" ? `승인했습니다. 담당 CLI에서 작업을 확인할 수 있습니다 (${r.value.id}).` : `반려했습니다 (${r.value.id}).`);
  });
}

export async function completeAction(f: FormData) {
  await run(f, async (ctx) => {
    const r = await completeRequest(ctx, s(f, "requestId"), version(f), s(f, "evidence"), s(f, "key"));
    return replayNote(r, `요청 ${r.value.id} 처리 완료를 기록했습니다.`);
  });
}

export async function rejectAction(f: FormData) {
  await run(f, async (ctx) => {
    const r = await rejectRequest(ctx, s(f, "requestId"), version(f), s(f, "reason"), s(f, "key"));
    return replayNote(r, `요청 ${r.value.id}를 반려·보류했습니다.`);
  });
}
