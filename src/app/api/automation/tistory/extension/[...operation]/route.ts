import { privateJson } from "@/app/admin/automation/blog/_utils/privateResponse";
import { htmlToInputBlocks } from "@/server/publish-hub/tistory-extension-content";
import { requestTistoryExtension } from "@/server/publish-hub/tistory-extension";

type Context = { params: Promise<{ operation: string[] }> };
export const dynamic = "force-dynamic";
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const publicationActions = ["status", "arm", "published", "failed", "uncertain"];

function extensionResult(result: Awaited<ReturnType<typeof requestTistoryExtension>>) {
  if (result.ok) return privateJson(result);
  const status = result.code === "DENIED" ? 401 : result.code === "UNAVAILABLE" ? 503 : result.code === "INVALID_INPUT" ? 400 : 409;
  return privateJson({ error: result.message }, { status });
}

export async function GET(request: Request, context: Context) {
  const { operation } = await context.params;
  if (operation.length !== 1 || operation[0] !== "whoami") return privateJson({ error: "존재하지 않는 기능입니다." }, { status: 404 });
  const result = await requestTistoryExtension(request.headers.get("authorization"), "whoami", null);
  if (!result.ok) return extensionResult(result);
  return privateJson({
    blogName: result.blogName,
    name: `${result.blogName}.tistory.com`,
    latestVersion: "v2.04",
    downloadUrl: "/api/admin/automation/tistory/extension-download",
  });
}

export async function POST(request: Request, context: Context) {
  const { operation } = await context.params;
  const input = await request.json().catch(() => null);
  if (!input || typeof input !== "object" || Array.isArray(input)) return privateJson({ error: "요청 형식을 확인해 주세요." }, { status: 400 });
  const auth = request.headers.get("authorization");
  if (operation.length === 1 && operation[0] === "task") {
    const result = await requestTistoryExtension(auth, "task", null, { blogName: input.blogName });
    if (!result.ok) return extensionResult(result);
    const task = result.task as { id: string; runId: string; leaseSeconds: number; title: string; html: string; tags: string[]; blogName: string } | null;
    if (!task) return privateJson({ task: null });
    const { blocks, tags } = htmlToInputBlocks(task.html, task.title);
    return privateJson({ task: {
      id: task.id, runId: task.runId, leaseSeconds: task.leaseSeconds, title: task.title, blogName: task.blogName,
      blocks, tags: [...new Set([...task.tags, ...tags])].slice(0, 30), automatic: true,
      publish: { category: "", visibility: "public", comment: "allow", topic: "", timing: "now", reserveDate: "", reserveTime: "" },
    } });
  }
  const [resource, targetId, operationName] = operation;
  if (operation.length !== 3 || resource !== "posts" || !targetId || !uuid.test(targetId)) {
    return privateJson({ error: "존재하지 않는 글입니다." }, { status: 404 });
  }
  const action = operationName === "auto-publish" ? input.action : operationName;
  if (typeof action !== "string" ||
    (operationName === "auto-publish" ? !publicationActions.includes(action) : !["heartbeat", "input-result"].includes(action))) {
    return privateJson({ error: "지원하지 않는 작업입니다." }, { status: 400 });
  }
  const result = await requestTistoryExtension(auth, action, targetId, {
    runId: input.runId, blogName: input.blogName, status: input.status, error: input.error, url: input.url,
  });
  if (action === "input-result" && result.ok) return privateJson({ success: true, persisted: true, status: input.status });
  return extensionResult(result);
}
