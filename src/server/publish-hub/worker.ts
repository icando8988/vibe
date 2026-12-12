/**
 * 발행 허브 H3 — 발행기 핵심(순수 의존성 주입, 시험 대상). 설계 5·6절.
 * 줄 하나 = 임대(publish_hub_claim) → 스위치(publish_hub_live_gate) → 미리보기 모양·막는 조건 → 플랫폼 어댑터 → 결과 기록(publish_hub_record_result).
 * - 줄마다 따로(한 줄 실패가 다른 줄에 번지지 않음). 스위치·내용에서 막히면 보내기 전 실패(failed, 마지막 요청 표시 없음).
 * - 마지막 게시 요청은 어댑터가 ctx.markFinal()이 true일 때만 보낸다(DB publish_hub_mark_final 커밋). 표시 뒤 예외는 모름(unknown).
 * - 자동 재시도 없음. 같은 줄을 이 실행 안에서 다시 잡지 않는다.
 * - 이 모듈은 process.env·네트워크를 직접 쓰지 않는다(어댑터가 받은 의존성으로).
 */
import type { HubRpc } from "./core";
import { isHubPlatform, parsePreview, previewBlocks, type HubPlatform, type HubPreview } from "./transform";

export type AdapterResult =
  | { status: "published"; externalId: string | null; externalUrl: string | null; kitRef?: string | null }
  | { status: "needs_human"; kitRef?: string | null; noticeCode?: string; noticeMessage?: string }
  | { status: "failed"; errorCode: string; errorMessage: string; kitRef?: string | null }
  | { status: "unknown"; errorCode: string; errorMessage: string; kitRef?: string | null };

export type ClaimedTarget = { id: string; itemId: string; platform: HubPlatform; preview: HubPreview; version: number; kitRef: string | null };
export type ClaimedItem = { id: string; createdBy: string | null; title: string; bodyHtml: string; summary: string; tags: string[]; images: { path: string; alt?: string }[]; coverIndex: number | null; linkUrl: string | null };
export type AdapterContext = {
  target: ClaimedTarget;
  item: ClaimedItem;
  /** 마지막 게시 요청 직전에 부른다. true일 때만 보낸다. kitRef를 주면 함께 기록. */
  markFinal: (kitRef?: string | null) => Promise<boolean>;
  /** 키트에 만든 글 번호를 표시 전에 적어 둔다(다시 실행 때 같은 키트 글을 다시 씀). 임대가 없으면 false. */
  noteKitRef: (kitRef: string) => Promise<boolean>;
};
export type Adapter = (ctx: AdapterContext) => Promise<AdapterResult>;

export type WorkerDeps = {
  getClient: () => HubRpc | null;
  workerId: string;
  leaseSeconds: number;
  adapters: Partial<Record<HubPlatform, Adapter>>;
};

export type TistoryHandoffRequest = { actorId: string; itemId: string; targetId: string; expectedVersion: number };
type RunOptions = { targetId?: string; handoff?: never } | { handoff: TistoryHandoffRequest; targetId?: never };

export type RunOutcome =
  | { kind: "idle" }
  | { kind: "done"; targetId: string; platform: HubPlatform; status: AdapterResult["status"]; errorCode: string | null }
  | { kind: "lease_lost"; targetId: string }
  | { kind: "error"; message: string };

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const ERR_MAX = 500;
const safeMsg = (s: string) => (s.length > ERR_MAX ? s.slice(0, ERR_MAX) : s);

function parseClaim(data: unknown): { target: ClaimedTarget | null; item: ClaimedItem | null; rawPlatform: string | null; previewOk: boolean } | null {
  const d = obj(data);
  if (!d || d.ok !== true) return null;
  if (d.target === null) return { target: null, item: null, rawPlatform: null, previewOk: false };
  const t = obj(d.target);
  const i = obj(d.item);
  if (!t || !i || typeof t.id !== "string" || typeof t.item_id !== "string" || typeof t.version !== "number") return null;
  const rawPlatform = typeof t.platform === "string" ? t.platform : null;
  if (!isHubPlatform(rawPlatform)) return { target: null, item: null, rawPlatform, previewOk: false };
  const preview = parsePreview(rawPlatform, t.preview);
  const item: ClaimedItem = {
    id: String(i.id),
    createdBy: typeof i.created_by === "string" ? i.created_by : null,
    title: String(i.title ?? ""),
    bodyHtml: String(i.body_html ?? ""),
    summary: String(i.summary ?? ""),
    tags: Array.isArray(i.tags) ? i.tags.filter((x): x is string => typeof x === "string") : [],
    images: Array.isArray(i.images) ? (i.images as unknown[]).flatMap((x) => { const o = obj(x); return o && typeof o.path === "string" ? [typeof o.alt === "string" ? { path: o.path, alt: o.alt } : { path: o.path }] : []; }) : [],
    coverIndex: Number.isInteger(i.cover_index) ? (i.cover_index as number) : null,
    linkUrl: typeof i.link_url === "string" ? i.link_url : null,
  };
  return {
    target: { id: t.id, itemId: t.item_id, platform: rawPlatform, preview: (preview ?? {}) as HubPreview, version: t.version, kitRef: typeof t.kit_ref === "string" ? t.kit_ref : null },
    item,
    rawPlatform,
    previewOk: preview !== null,
  };
}

async function record(client: HubRpc, deps: WorkerDeps, targetId: string, r: AdapterResult): Promise<"ok" | "lease_lost" | "error"> {
  const isErr = r.status === "failed" || r.status === "unknown";
  // 사람 발행 대기의 안내(예: 네이버 입력기의 글은 예전 내용)는 이유 칸에 함께 적는다
  const notice = r.status === "needs_human" && r.noticeCode && r.noticeMessage ? { code: r.noticeCode, message: r.noticeMessage } : null;
  try {
    const res = await client.rpc("publish_hub_record_result", {
      p_target_id: targetId,
      p_worker: deps.workerId,
      p_status: r.status,
      p_kit_ref: r.kitRef ?? null,
      p_external_id: r.status === "published" ? r.externalId : null,
      p_external_url: r.status === "published" ? r.externalUrl : null,
      p_error_code: isErr ? r.errorCode : (notice?.code ?? null),
      p_error_message: isErr ? safeMsg(r.errorMessage) : notice ? safeMsg(notice.message) : null,
    });
    if (res.error) return "error";
    const d = obj(res.data);
    if (d?.ok === true) return "ok";
    return d?.code === "LEASE_LOST" ? "lease_lost" : "error";
  } catch {
    return "error";
  }
}

/** 일반 작업은 기존 임대를 쓰고, 관리자 인계는 지정 줄 전용 임대를 쓴다. */
export async function runOnce(deps: WorkerDeps, opts: RunOptions = {}): Promise<RunOutcome> {
  const client = deps.getClient();
  if (!client) return { kind: "error", message: "not_configured" };
  let claim;
  try {
    const lease = { p_worker: deps.workerId, p_lease_seconds: deps.leaseSeconds };
    const res = opts.handoff
      ? await client.rpc("publish_hub_claim_tistory_handoff", {
          ...lease, p_actor_id: opts.handoff.actorId, p_item_id: opts.handoff.itemId,
          p_target_id: opts.handoff.targetId, p_expected_version: opts.handoff.expectedVersion,
        })
      : await client.rpc("publish_hub_claim", { ...lease, p_target_id: opts.targetId ?? null });
    if (res.error) return { kind: "error", message: "claim_failed" };
    const rejected = opts.handoff ? obj(res.data) : null;
    if (rejected?.ok === false && typeof rejected.code === "string") return { kind: "error", message: rejected.code };
    claim = parseClaim(res.data);
  } catch {
    return { kind: "error", message: "claim_failed" };
  }
  if (!claim) return { kind: "error", message: "claim_parse" };
  if (!claim.target || !claim.item) return { kind: "idle" };
  const { target, item } = claim;

  let markedFinal = false;
  const finish = async (r: AdapterResult): Promise<RunOutcome> => {
    // 표시 뒤에 어댑터가 실패로 돌려줘도, DB가 판단할 수 있게 그대로 보낸다(실패는 보냄 표시가 남아 다시 보내기는 승인 필요).
    const rec = await record(client, deps, target.id, r);
    if (rec === "lease_lost") return { kind: "lease_lost", targetId: target.id };
    if (rec === "error") return { kind: "error", message: "record_failed" };
    return { kind: "done", targetId: target.id, platform: target.platform, status: r.status, errorCode: r.status === "failed" || r.status === "unknown" ? r.errorCode : null };
  };

  // 1. 스위치(전역 AND 플랫폼). 읽기 실패도 닫힘.
  let open = false;
  try {
    const g = await client.rpc("publish_hub_live_gate", { p_platform: target.platform });
    open = !g.error && g.data === true;
  } catch {
    open = false;
  }
  if (!open) return finish({ status: "failed", errorCode: "SWITCH_OFF", errorMessage: "게시 스위치가 꺼져 있어 보내지 않았습니다." });

  // 2. 미리보기 모양·막는 조건
  if (!claim.previewOk) return finish({ status: "failed", errorCode: "PREVIEW_INVALID", errorMessage: "미리보기 모양이 올바르지 않아 보내지 않았습니다. 다시 저장해 주세요." });
  const blocks = previewBlocks(target.platform, target.preview);
  if (blocks.length) return finish({ status: "failed", errorCode: "PREVIEW_BLOCKED", errorMessage: blocks.map((b) => b.message).join(" ") });

  // 3. 어댑터
  const adapter = deps.adapters[target.platform];
  if (!adapter) return finish({ status: "failed", errorCode: "ADAPTER_NOT_READY", errorMessage: "이 플랫폼 발행은 아직 준비되지 않았습니다." });
  const markFinal = async (kitRef?: string | null): Promise<boolean> => {
    if (markedFinal) return false; // 한 실행에 한 번만
    try {
      const res = await client.rpc("publish_hub_mark_final", { p_target_id: target.id, p_worker: deps.workerId, p_kit_ref: kitRef ?? null });
      const ok = !res.error && obj(res.data)?.ok === true;
      if (ok) markedFinal = true;
      return ok;
    } catch {
      return false;
    }
  };
  const noteKitRef = async (kitRef: string): Promise<boolean> => {
    try {
      const res = await client.rpc("publish_hub_note_kit_ref", { p_target_id: target.id, p_worker: deps.workerId, p_kit_ref: kitRef });
      return !res.error && obj(res.data)?.ok === true;
    } catch {
      return false;
    }
  };
  let result: AdapterResult;
  try {
    result = await adapter({ target, item, markFinal, noteKitRef });
  } catch {
    result = markedFinal
      ? { status: "unknown", errorCode: "ADAPTER_ERROR_AFTER_SEND", errorMessage: "게시 요청 뒤 처리 중 오류가 났습니다. 플랫폼에서 올라갔는지 확인해 주세요." }
      : { status: "failed", errorCode: "ADAPTER_ERROR", errorMessage: "보내기 전 처리 중 오류가 나 보내지 않았습니다." };
  }
  // 어댑터가 표시 없이 올라감·모름을 말하면 DB가 거절한다(FINAL_NOT_MARKED) → 여기서 먼저 실패로 바꿔 줄이 남지 않게.
  if ((result.status === "published" || result.status === "unknown") && !markedFinal) {
    result = { status: "failed", errorCode: "ADAPTER_CONTRACT", errorMessage: "어댑터가 마지막 요청 표시 없이 결과를 돌려줘 실패로 기록했습니다." };
  }
  return finish(result);
}

/**
 * 여러 줄. 줄마다 따로 처리하고, 시간·개수 한도 안에서 멈춘다.
 * minRemainingMs: 남은 시간이 이보다 적으면 새 줄을 잡지 않는다(늦게 시작한 줄이 실행 한도에 잘려 모름이 되지 않게, 다음 실행이 잡음).
 */
export async function runBatch(deps: WorkerDeps, opts: { max: number; deadlineMs: number; minRemainingMs?: number; now?: () => number }): Promise<RunOutcome[]> {
  const now = opts.now ?? Date.now;
  const end = now() + opts.deadlineMs;
  const min = Math.max(0, opts.minRemainingMs ?? 0);
  const out: RunOutcome[] = [];
  for (let i = 0; i < opts.max && end - now() > min; i++) {
    const r = await runOnce(deps);
    out.push(r);
    if (r.kind === "idle" || r.kind === "error") break;
  }
  return out;
}
