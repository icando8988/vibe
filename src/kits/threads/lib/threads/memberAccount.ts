import "server-only";
import { requireDistributionActor } from "@/server/distribution/actor";
import { getServiceRpcClient } from "@/server/distribution/blog/service";
import { listConnections, readCredentialForWorker } from "@/server/distribution/connections/service";
import { loadKeyring } from "@/server/distribution/connections/crypto";

export const PROGRAM_SLUG = "threads-kit";
export const THREADS_PUBLISH_SCOPES = ["threads_basic", "threads_content_publish"];
export type ThreadsAccountForUser = { threads_user_id: string; username: string | null; access_token: string; token_expires_at: string | null; source: "shared"; connected_via: string | null; connection_id: string };

export async function getThreadsAccountForUser(userId: string): Promise<ThreadsAccountForUser | null> {
  const actor = await requireDistributionActor();
  if (!actor.ok || actor.actorId !== userId) return null;
  const deps = { resolveActor: requireDistributionActor, getClient: getServiceRpcClient };
  const listed = await listConnections(deps);
  if (listed.status !== "ok") return null;
  const row = listed.connections.find((c) => c.channel === "threads" && c.status === "connected" && !c.expired && THREADS_PUBLISH_SCOPES.every((s) => c.scopes.includes(s)));
  if (!row) return null;
  const result = await readCredentialForWorker({ getClient: getServiceRpcClient, getKeyring: () => loadKeyring(process.env) }, { ownerId: userId, connectionId: row.id, expectChannel: "threads" });
  if (result.status !== "ok") return null;
  return { threads_user_id: row.providerAccountId, username: row.accountLabel, access_token: result.credential.token.reveal(), token_expires_at: row.expiresAt, source: "shared", connected_via: PROGRAM_SLUG, connection_id: row.id };
}

export async function saveSharedThreadsAccount(): Promise<void> { throw new Error("Threads 계정은 공용 연결 화면에서 연결하십시오."); }
export async function deleteSharedThreadsAccount(): Promise<void> { throw new Error("Threads 계정은 공용 연결 화면에서 해제하십시오."); }
