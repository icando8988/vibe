import "server-only";
import { loadKeyring } from "@/server/distribution/connections/crypto";
import { getServiceRpcClient } from "@/server/distribution/blog/service";
import { getLiveControls } from "@/server/distribution/runtime-controls";
import type { ActorResult } from "@/server/distribution/actor-core";
import { THREADS_RUNNER_ENV } from "@/server/distribution/live/threads-runner";

export async function threadsPublishEnabled(actorId: string): Promise<boolean> {
  if (process.env[THREADS_RUNNER_ENV.enabled] !== "1" || loadKeyring(process.env).status !== "ok") return false;
  const client = getServiceRpcClient();
  if (!client) return false;
  const resolveActor = async (): Promise<ActorResult> => ({ ok: true, actorId });
  const controls = await getLiveControls({ resolveActor, getClient: () => client });
  return controls.status === "ok" && controls.data.some((c) => c.scope === "global" && c.liveEnabled) && controls.data.some((c) => c.scope === "threads" && c.liveEnabled);
}
