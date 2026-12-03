/**
 * 관리자 권한 승인 관리 — 서버 전용 연결. 요청마다 세션으로 승인 관리자(role=admin AND approved)를 다시 확인하고,
 * service_role RPC에 actor id를 넘긴다. RPC도 같은 판정을 다시 한다(distribution_assert_admin_actor).
 */
import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import { requireDistributionActor } from "@/server/distribution/actor";
import { noticeOfDbError, parseRoleRequests, validateDecision, type RoleNotice, type RoleRequestRow } from "./core";

export type RoleListResult = { status: "ok"; rows: RoleRequestRow[] } | { status: "denied" | "not_ready" | "error" };

export async function loadRoleRequests(): Promise<RoleListResult> {
  const actor = await requireDistributionActor();
  if (!actor.ok) return { status: "denied" };
  const client = createSupabaseServiceClient();
  if (!client) return { status: "not_ready" };
  try {
    const { data, error } = await client.rpc("admin_list_role_requests", { p_actor_id: actor.actorId });
    if (error) return { status: noticeOfDbError(error) === "denied" ? "denied" : "error" };
    const rows = parseRoleRequests(data);
    return rows ? { status: "ok", rows } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}

export async function decideRoleRequest(fd: FormData): Promise<RoleNotice> {
  const actor = await requireDistributionActor();
  if (!actor.ok) return "denied";
  const input = validateDecision(fd);
  if (!input.ok) return input.notice;
  const client = createSupabaseServiceClient();
  if (!client) return "not_ready";
  try {
    const { data, error } = await client.rpc("admin_decide_role_request", {
      p_actor_id: actor.actorId,
      p_user_id: input.value.userId,
      p_decision: input.value.decision,
      p_expected_status: input.value.expectedStatus,
      p_reason: input.value.reason,
    });
    if (error) return noticeOfDbError(error);
    return typeof data === "string" ? "saved" : "uncertain";
  } catch {
    return "uncertain";
  }
}
