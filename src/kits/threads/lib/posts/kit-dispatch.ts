import "server-only";
import { randomUUID } from "node:crypto";
import { loadKeyring } from "@/server/distribution/connections/crypto";
import { getServiceRpcClient } from "@/server/distribution/blog/service";
import { readCredentialForWorker, markReauthRequired } from "@/server/distribution/connections/service";
import type { ActorResult } from "@/server/distribution/actor-core";
import { isThreadsPublishOutcomeUnknown, publishThreadsPost } from "@/kits/threads/lib/threads/client";
import { threadsPublishEnabled } from "./publish-gate";

export type KitDispatchItem = { post_id: string; owner_id: string; connection_id: string; content: string; image_url: string | null; video_filename: string | null };
export type KitDispatchResult = { postId: string; success: boolean; errorMessage?: string };

function record(value: unknown): value is Record<string, unknown> { return Boolean(value && typeof value === "object" && !Array.isArray(value)); }

async function claim(workerId: string, ownerId: string | null, limit: number): Promise<KitDispatchItem[]> {
  const client = getServiceRpcClient();
  if (!client) throw new Error("Threads 예약 실행 저장소를 사용할 수 없습니다.");
  const res = await client.rpc("kit_threads_claim_due_posts", { p_worker_id: workerId, p_owner_id: ownerId, p_limit: limit });
  if (res.error || !Array.isArray(res.data)) throw new Error("Threads 예약 게시물을 가져오지 못했습니다.");
  const out: KitDispatchItem[] = [];
  for (const raw of res.data) {
    if (!record(raw) || typeof raw.post_id !== "string" || typeof raw.owner_id !== "string" || typeof raw.connection_id !== "string" || typeof raw.content !== "string" || (raw.image_url !== null && typeof raw.image_url !== "string") || (raw.video_filename !== null && typeof raw.video_filename !== "string")) throw new Error("예약 게시물 응답 형식이 올바르지 않습니다.");
    out.push(raw as KitDispatchItem);
  }
  return out;
}

async function complete(item: KitDispatchItem, workerId: string, result: { ok: boolean; unknown?: boolean; postId?: string; permalink?: string | null; error?: string }) {
  const client = getServiceRpcClient();
  if (!client) throw new Error("Threads 예약 실행 저장소를 사용할 수 없습니다.");
  const res = await client.rpc("kit_threads_complete_post", {
    p_owner_id: item.owner_id, p_post_id: item.post_id, p_worker_id: workerId,
    p_success: result.ok, p_external_post_id: result.postId ?? null, p_permalink: result.permalink ?? null,
    p_error_message: result.ok ? null : (result.error ?? "Threads 게시에 실패했습니다.").slice(0, 500),
    p_outcome_unknown: result.unknown ?? false,
  });
  if (res.error || res.data !== true) throw new Error("Threads 게시 결과를 기록하지 못했습니다. 중복 게시 방지를 위해 이 작업은 재전송하지 않았습니다.");
}

export async function dispatchKitScheduledPosts(ownerId: string | null = null, limit = 10): Promise<KitDispatchResult[]> {
  const workerId = `threads-kit-${randomUUID()}`;
  const items = await claim(workerId, ownerId, limit);
  const results: KitDispatchResult[] = [];
  for (const item of items) {
    try {
      if (!(await threadsPublishEnabled(item.owner_id))) {
        await complete(item, workerId, { ok: false, error: "Threads 게시 스위치 또는 암호화 저장소가 꺼져 있습니다." });
        results.push({ postId: item.post_id, success: false, errorMessage: "게시 스위치가 꺼져 있습니다." });
        continue;
      }
      const credential = await readCredentialForWorker({ getClient: getServiceRpcClient, getKeyring: () => loadKeyring(process.env) }, { ownerId: item.owner_id, connectionId: item.connection_id, expectChannel: "threads" });
      if (credential.status !== "ok") {
        await complete(item, workerId, { ok: false, error: `연결 자격 증명을 사용할 수 없습니다 (${credential.status}).` });
        results.push({ postId: item.post_id, success: false, errorMessage: "Threads 연결을 확인해 주세요." });
        continue;
      }
      try {
        const media = item.image_url?.split(",").map((u) => u.trim()).filter(Boolean) ?? [];
        const published = await publishThreadsPost({
          accessToken: credential.credential.token.reveal(), threadsUserId: credential.credential.providerAccountId,
          text: item.content, imageUrl: media.length === 1 ? media[0] : null, imageUrls: media.length > 1 ? media : undefined,
          videoUrl: item.video_filename,
        });
        await complete(item, workerId, { ok: true, postId: published.threadsPostId, permalink: published.permalink });
        results.push({ postId: item.post_id, success: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Threads 게시에 실패했습니다.";
        if (isThreadsPublishOutcomeUnknown(error)) {
          await complete(item, workerId, { ok: false, unknown: true, error: message });
          results.push({ postId: item.post_id, success: false, errorMessage: message });
          continue;
        }
        if (/\b401\b|invalid.*token|oauth.*token/i.test(message)) {
          const resolveActor = async (): Promise<ActorResult> => ({ ok: true, actorId: item.owner_id });
          await markReauthRequired({ resolveActor, getClient: getServiceRpcClient }, { connectionId: credential.credential.connectionId, expectedVersion: credential.credential.rowVersion, reason: "provider_auth" });
        }
        await complete(item, workerId, { ok: false, error: message });
        results.push({ postId: item.post_id, success: false, errorMessage: "Threads 게시에 실패했습니다." });
      }
    } catch (error) {
      results.push({ postId: item.post_id, success: false, errorMessage: error instanceof Error ? error.message : "처리 실패" });
    }
  }
  return results;
}
