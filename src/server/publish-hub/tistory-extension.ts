import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";

type ExtensionError = { ok: false; code: string; message: string };
export type TistoryConnectionView = {
  ok: true;
  blogName: string | null;
  expired: boolean;
  jobs: { id: string; title: string; state: string; url: string | null; hubConfirmed: boolean | null }[];
};
type Result = { ok: true; [key: string]: unknown } | ExtensionError;
const unavailable: ExtensionError = { ok: false, code: "UNAVAILABLE", message: "티스토리 연결을 확인하지 못했습니다." };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export function tistoryBlogName(input: string): string | null {
  const candidate = input.trim().toLowerCase();
  const valid = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
  if (valid.test(candidate)) return candidate;
  try {
    const url = new URL(candidate.includes("://") ? candidate : `https://${candidate}`);
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
    const blog = url.hostname.slice(0, -".tistory.com".length);
    return url.hostname === `${blog}.tistory.com` && valid.test(blog) ? blog : null;
  } catch {
    return null;
  }
}

async function call(fn: string, args: Record<string, unknown>): Promise<Result> {
  try {
    const client = createSupabaseServiceClient();
    if (!client) return unavailable;
    const { error, data } = await client.rpc(fn, args);
    if (error?.code === "42501") return { ok: false, code: "DENIED", message: "승인된 관리자만 이용할 수 있습니다." };
    if (!error && data && typeof data.ok === "boolean") return data as Result;
  } catch {
    // Keep transport failures separate from publication results.
  }
  return unavailable;
}

export async function readTistoryConnection(actorId: string): Promise<TistoryConnectionView | null> {
  const data = await call("tistory_extension_web", { p_actor: actorId, p_action: "read" });
  return data.ok ? data as unknown as TistoryConnectionView : null;
}

export async function saveTistoryConnection(actorId: string, address: string) {
  const blogName = tistoryBlogName(address);
  if (!blogName) return { ok: false, message: "티스토리 블로그 주소를 확인해 주세요." } as const;
  const token = `pat_${randomBytes(32).toString("hex")}`;
  const result = await call("tistory_extension_web", { p_actor: actorId, p_action: "connect", p_data: { blogName, tokenHash: hash(token) } });
  return result.ok ? { ok: true, token } as const : result;
}

export async function enqueueTistoryPost(actorId: string, targetId: string, packageHash: string) {
  return call("tistory_extension_web", { p_actor: actorId, p_action: "enqueue", p_data: { targetId, packageHash } });
}

export async function requestTistoryExtension(authorization: string | null, action: string, targetId: string | null, data: Record<string, unknown> = {}) {
  const token = /^Bearer (pat_[0-9a-f]{64})$/.exec(authorization ?? "")?.[1];
  if (!token) return { ok: false, code: "DENIED", message: "티스토리 확장 연결 코드를 확인해 주세요." } as const;
  return call("tistory_extension_request", { p_hash: hash(token), p_action: action, p_target: targetId, p_data: data });
}
