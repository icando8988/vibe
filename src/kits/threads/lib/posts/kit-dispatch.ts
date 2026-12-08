import "server-only";
import { randomUUID } from "node:crypto";
import { loadKeyring } from "@/server/distribution/connections/crypto";
import { getServiceRpcClient } from "@/server/distribution/blog/service";
import { readCredentialForWorker, markReauthRequired } from "@/server/distribution/connections/service";
import type { ActorResult } from "@/server/distribution/actor-core";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import { isThreadsPublishNotSent, isThreadsPublishOutcomeUnknown, publishThreadsPost, THREADS_MIN_TIME_FOR_FINAL_PUBLISH_MS } from "@/kits/threads/lib/threads/client";
import { threadsPublishEnabled } from "./publish-gate";

export type KitDispatchItem = { post_id: string; owner_id: string; connection_id: string; content: string; image_url: string | null; video_filename: string | null };
export type KitDispatchResult = { postId: string; success: boolean; errorMessage?: string };

/**
 * 게시 안전 장치(BE-THREADS-PUBLISH-SAFETY, Claude-master msg_de66f7ff0b21).
 * - 실행 마감: 예약 실행 경로 maxDuration 300초에서 기록 여유 10초를 뺀 290초. 마지막 게시 직전 130초가 안 남으면 보내지 않고 예약으로 되돌린다.
 * - 멈춘 글 정리: 「게시 중」으로 10분(경로 한도의 두 배) 넘게 멈춘 글은 마지막 게시를 보냈는지 알 수 없으므로 publish_unknown으로 바꾼다(다시 보내지 않음).
 */
export const KIT_DISPATCH_RUN_BUDGET_MS = 290_000;
export const KIT_STUCK_PUBLISHING_MS = 10 * 60_000;
export const KIT_STUCK_PUBLISHING_MESSAGE =
  "게시 처리가 중간에 끊겨 결과를 확인하지 못했습니다. Threads에서 올라갔는지 확인한 뒤, 올라가지 않았을 때만 다시 게시해 주세요.";

type ServiceTable = ReturnType<NonNullable<ReturnType<typeof createSupabaseServiceClient>>["from"]>;
function postsTable(): ServiceTable | null {
  const client = createSupabaseServiceClient();
  return client ? client.from("threads_posts") : null;
}

/** 10분 넘게 「게시 중」에 멈춘 글 → publish_unknown. 한 건씩 바꾸고(관리자 확인 트리거가 한 건을 거절해도 나머지는 진행), 실패해도 예약 실행은 막지 않는다. */
export async function sweepStuckPublishing(ownerId: string | null, now = Date.now()): Promise<number> {
  try {
    const cutoff = new Date(now - KIT_STUCK_PUBLISHING_MS).toISOString();
    const table = postsTable();
    if (!table) return 0;
    let query = table.select("id, user_id").eq("status", "publishing").lt("updated_at", cutoff);
    if (ownerId) query = query.eq("user_id", ownerId);
    const { data, error } = await query.limit(50);
    if (error || !Array.isArray(data)) return 0;
    let changed = 0;
    for (const row of data as Array<{ id: string; user_id: string }>) {
      const res = await postsTable()!
        .update({ status: "publish_unknown", error_message: KIT_STUCK_PUBLISHING_MESSAGE, dispatch_worker_id: null })
        .eq("id", row.id).eq("user_id", row.user_id).eq("status", "publishing").lt("updated_at", cutoff)
        .select("id").maybeSingle();
      if (!res.error && res.data) changed++;
    }
    return changed;
  } catch {
    return 0;
  }
}

/** 마지막 게시를 보내지 않은 글을 예약 상태로 되돌린다(다음 실행이 다시 가져감). 이 실행이 잡은 글만. 되돌리기 실패면 false. */
/**
 * 마감 부족으로 되돌린 횟수(R1B, Claude-master msg_bff329a057c8). DB 변경 없이 예약 글의 error_message 앞머리 「[마감 미룸 n/3]」로 센다.
 * 예약 claim이 error_message를 지우므로, claim 바로 전에 표시를 읽어 둔다(readDeferrals). 글을 고쳐 다시 저장하면 표시가 지워져 처음부터 센다.
 * 이 글 자신의 처리로 마감이 모자랄 때(마지막 게시 직전 NotSent)만 센다. 앞 글 때문에 시작도 못 한 경우는 세지 않고 표시만 그대로 둔다.
 * 3번 되돌린 뒤 또 모자라면 보통 실패(failed) + 안내. 마지막 게시는 한 번도 보내지 않았으므로 중복 위험이 없다.
 */
export const KIT_MAX_DEADLINE_DEFERRALS = 3;
export const KIT_DEFERRAL_GIVE_UP_MESSAGE =
  "영상 처리가 오래 걸려 예약 실행 시간 안에 게시하지 못했습니다(3번 미룸). 게시는 보내지 않았으니 다시 예약하거나 지금 게시해 주세요.";
const DEFERRAL_MARK = /^\[마감 미룸 (\d+)\/\d+\]/;
export function deferralMessage(count: number): string {
  return `[마감 미룸 ${count}/${KIT_MAX_DEADLINE_DEFERRALS}] 미디어 처리가 오래 걸려 게시를 보내지 않고 다음 예약 실행으로 미뤘습니다.`;
}
export function deferralCount(errorMessage: unknown): number {
  const m = typeof errorMessage === "string" ? DEFERRAL_MARK.exec(errorMessage) : null;
  return m ? Number(m[1]) : 0;
}

/** claim 전에 「마감 미룸」 표시가 있는 예약 글의 횟수를 읽는다. 읽지 못하면 빈 표(횟수 0으로 봄 — 그래도 게시는 보내지 않으므로 안전). */
export async function readDeferrals(ownerId: string | null): Promise<Map<string, { count: number; message: string }>> {
  const out = new Map<string, { count: number; message: string }>();
  try {
    const table = postsTable();
    if (!table) return out;
    let query = table.select("id, error_message").eq("status", "scheduled").like("error_message", "[마감 미룸 %");
    if (ownerId) query = query.eq("user_id", ownerId);
    const { data, error } = await query.limit(200);
    if (error || !Array.isArray(data)) return out;
    for (const row of data as Array<{ id: string; error_message: string | null }>) {
      const count = deferralCount(row.error_message);
      if (count > 0) out.set(row.id, { count, message: row.error_message ?? "" });
    }
  } catch {
    // 읽기 실패는 0으로 본다
  }
  return out;
}

async function releaseToScheduled(item: KitDispatchItem, workerId: string, errorMessage: string | null = null): Promise<boolean> {
  try {
    const table = postsTable();
    if (!table) return false;
    const res = await table
      .update({ status: "scheduled", dispatch_worker_id: null, dispatch_started_at: null, error_message: errorMessage })
      .eq("id", item.post_id).eq("user_id", item.owner_id).eq("status", "publishing").eq("dispatch_worker_id", workerId)
      .select("id").maybeSingle();
    return !res.error && Boolean(res.data);
  } catch {
    return false;
  }
}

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
  const deadlineAt = Date.now() + KIT_DISPATCH_RUN_BUDGET_MS;
  await sweepStuckPublishing(ownerId);
  const workerId = `threads-kit-${randomUUID()}`;
  const deferrals = await readDeferrals(ownerId);
  const items = await claim(workerId, ownerId, limit);
  const results: KitDispatchResult[] = [];
  for (const item of items) {
    try {
      // 마감이 가까우면 시작하지 않고 바로 예약으로 되돌린다(아무것도 보내지 않음).
      if (deadlineAt - Date.now() < THREADS_MIN_TIME_FOR_FINAL_PUBLISH_MS) {
        const released = await releaseToScheduled(item, workerId, deferrals.get(item.post_id)?.message ?? null);
        if (!released) await complete(item, workerId, { ok: false, error: "남은 실행 시간이 부족해 게시를 시작하지 않았습니다. 다시 예약하거나 게시해 주세요." });
        results.push({ postId: item.post_id, success: false, errorMessage: "다음 실행으로 미뤘습니다." });
        continue;
      }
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
          videoUrl: item.video_filename, deadlineAt,
        });
        await complete(item, workerId, { ok: true, postId: published.threadsPostId, permalink: published.permalink });
        results.push({ postId: item.post_id, success: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Threads 게시에 실패했습니다.";
        if (isThreadsPublishNotSent(error)) {
          // 마지막 게시를 보내지 않았다: 예약으로 되돌려 다음 실행이 다시 올리게 한다. 되돌리기 실패면 보통 실패(다시 게시 가능)로 남긴다.
          const next = (deferrals.get(item.post_id)?.count ?? 0) + 1;
          if (next > KIT_MAX_DEADLINE_DEFERRALS) {
            await complete(item, workerId, { ok: false, error: KIT_DEFERRAL_GIVE_UP_MESSAGE });
            results.push({ postId: item.post_id, success: false, errorMessage: KIT_DEFERRAL_GIVE_UP_MESSAGE });
            continue;
          }
          if (!(await releaseToScheduled(item, workerId, deferralMessage(next)))) await complete(item, workerId, { ok: false, error: message });
          results.push({ postId: item.post_id, success: false, errorMessage: "다음 실행으로 미뤘습니다." });
          continue;
        }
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
