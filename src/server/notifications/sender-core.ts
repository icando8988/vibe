/**
 * F05 운영 알림 발송기(순수 로직, BE-NOTIFICATION-SENDER, Claude-back 2026-12-12).
 * 근거: Codex-master msg_17b8e5acc659(Resend 인증 도메인 send.wonderfulodyssey.com, 모의 전송으로만 검증),
 *       R2 msg_e1c1a3219341(응답 유실 뒤 같은 키·같은 내용, 키 만료 뒤 동작, 시간 여유, 관리자 주소 서로 안 보이게).
 *
 * 흐름: DB notification_sender_claim(개수) → 알림마다 받는 사람 한 명씩 전송 → notification_sender_complete(결과).
 * - 꺼짐이면(deps.enabled false) DB 연결도 만들지 않는다. 설정(발신 주소·키·사이트 주소)이 없으면 not_configured.
 * - 받는 사람마다 따로 보낸다(관리자끼리 주소가 보이지 않음). 키 = notification/{id}/g{세대}/{주소 해시 16자}.
 *   키는 시도 횟수와 무관 → 응답 유실 뒤 재시도·기록 전 중단·관리자 다시 보내기 모두 같은 키·같은 내용(글은 알림 내용만으로 정해짐).
 *   제공자가 이미 받은 요청이면 같은 결과를 돌려주고 다시 보내지 않는다. 일부 받는 사람만 실패해 다시 보내도 이미 간 사람은 키로 걸러진다.
 *   키 보관(24시간) 전에 DB가 23시간 넘은 알림을 IDEMPOTENCY_EXPIRED로 멈추고 세대를 올린다(마이그레이션 20261212110000).
 * - 결과 나누기: 모두 보냄 → sent / 하나라도 잠시 문제(429·5xx·시간 초과·연결 실패·응답 번호 없음·동시 같은 키 409) → retry
 *   / 요청 자체가 틀림(400·422, 같은 키에 다른 내용 409) → fail / 키·발신 도메인 문제(401·403) → 실행을 멈추고 남은 점유를 푼다(release).
 * - 시간 예산: 한 번 실행 기본 10개, 요청당 10초, 예산 120초. 예산을 넘으면 남은 알림은 점유만 풀고 다음 실행으로(경로 최대 300초·점유 5분보다 넉넉히).
 * - 받는 사람이 없으면 fail NO_RECIPIENT. 기록에는 짧은 오류 코드만(주소·응답 본문 원문 없음).
 * - R3(msg_49b252c27a07): 알림마다 첫 외부 요청 직전에 notification_sender_mark_attempt로 처음 보낸 시각을 DB에 먼저 확정한다.
 *   그 기록이 실패하면(오류) 실행 전체를 error로 끝내고 보내지 않는다. 점유를 잃었거나 키가 만료됐으면 그 알림은 건너뛴다.
 *   요청 없이 점유만 푼 알림(예산·설정 멈춤 뒤 남은 것)은 시각이 비어 있어 "보낸 적 없음"으로 구분된다.
 */
import { createHash } from "node:crypto";
import { NOTIFICATION_KINDS, type NotificationKind } from "@/lib/domain/notification-kinds";

export interface SenderRpc {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface OutgoingEmail {
  from: string;
  to: [string];
  subject: string;
  text: string;
  idempotencyKey: string;
}

export type TransportResult =
  | { kind: "sent"; id: string }
  | { kind: "retry"; code: string }
  | { kind: "fail"; code: string }
  | { kind: "config"; code: string };

export type Transport = (mail: OutgoingEmail) => Promise<TransportResult>;

export interface SenderDeps {
  /** 실제 발송 스위치(NOTIFICATION_SENDING=on 그리고 실거래 스위치). 부를 때마다 읽는다. */
  enabled: boolean;
  from: string | null;
  siteUrl: string | null;
  getClient: () => SenderRpc | null;
  transport: Transport | null;
  /** 시계(시험에서 바꿈). 없으면 Date.now. */
  now?: () => number;
}

export interface ClaimedNotification {
  id: string;
  kind: NotificationKind;
  audience: "member" | "admins";
  orderId: string | null;
  campaignId: string | null;
  payload: Record<string, unknown>;
  attempts: number;
  sendGeneration: number;
  claimToken: string;
  recipients: string[];
}

export type SenderRunResult =
  | { status: "disabled" }
  | { status: "not_configured" }
  | { status: "error" }
  | { status: "ok"; claimed: number; sent: number; retry: number; failed: number; released: number; leaseLost: number; stoppedOnConfig: boolean; stoppedOnBudget: boolean };

export const SENDER_DEFAULT_MAX = 10;
export const SENDER_REQUEST_TIMEOUT_MS = 10_000;
export const SENDER_BUDGET_MS = 120_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>",;]{1,64}@[A-Za-z0-9.-]{1,253}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** 발신 주소 형식: "이름 <주소>" 또는 "주소". 주소 부분이 메일 모양이어야 한다. */
export function validFrom(v: string | null | undefined): v is string {
  if (typeof v !== "string" || v.length > 200) return false;
  const m = /^(?:[^<>\r\n]{1,100} )?<([^<>\s]+)>$/.exec(v.trim());
  return EMAIL.test(m ? m[1]! : v.trim());
}

/** DB가 돌려준 한 줄 해석. 모양이 틀리면 null(그 줄은 건드리지 않고 점유가 5분 뒤 풀림). */
export function parseClaimed(raw: unknown): ClaimedNotification | null {
  if (!isRecord(raw)) return null;
  const { id, kind, audience, order_id, campaign_id, payload, attempts, send_generation, claim_token, recipients } = raw;
  if (typeof id !== "string" || !UUID.test(id) || typeof claim_token !== "string" || !UUID.test(claim_token)) return null;
  if (typeof kind !== "string" || !Object.hasOwn(NOTIFICATION_KINDS, kind)) return null;
  if (audience !== "member" && audience !== "admins") return null;
  if (!Number.isSafeInteger(attempts) || (attempts as number) < 0) return null;
  if (!Number.isSafeInteger(send_generation) || (send_generation as number) < 0) return null;
  if (!isRecord(payload) || !Array.isArray(recipients)) return null;
  const to = recipients.filter((r): r is string => typeof r === "string" && EMAIL.test(r));
  if (to.length !== recipients.length) return null;
  const uuidOrNull = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);
  return {
    id, kind: kind as NotificationKind, audience, orderId: uuidOrNull(order_id), campaignId: uuidOrNull(campaign_id),
    payload, attempts: attempts as number, sendGeneration: send_generation as number, claimToken: claim_token, recipients: to,
  };
}

const krw = (v: unknown) => (Number.isSafeInteger(v) && (v as number) >= 0 ? `${(v as number).toLocaleString("ko-KR")}원` : null);
const qty = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? `${v as number}권` : null);

/** 메일 제목·본문(글자만). 알림 내용(종류·payload·주문)과 사이트 주소만으로 정해진다 — 시도마다 같은 글. 계좌·연락처 없음. */
export function buildNotificationEmail(n: ClaimedNotification, siteUrl: string): { subject: string; text: string } {
  const label = NOTIFICATION_KINDS[n.kind].label;
  const base = siteUrl.replace(/\/+$/, "");
  const link = n.audience === "member"
    ? `${base}/me/participations${n.orderId ? `/${n.orderId}` : ""}`
    : `${base}/admin/participation`;
  const lines = [label, ""];
  const q = qty(n.payload.quantity);
  const t = krw(n.payload.total_krw);
  if (q) lines.push(`수량: ${q}`);
  if (t) lines.push(`금액: ${t}`);
  if (q || t) lines.push("");
  lines.push(n.audience === "member" ? "자세한 내용은 아래에서 확인해 주세요." : "관리자 화면에서 확인해 주세요.", link, "",
    "이 메일은 보내기 전용입니다. 원더풀 오디세이");
  return { subject: `[원더풀 오디세이] ${label}`, text: lines.join("\n") };
}

/** 받는 사람 한 명의 중복 방지 키. 시도 횟수는 넣지 않는다(응답 유실 뒤에도 같은 키). */
export function idempotencyKeyOf(n: Pick<ClaimedNotification, "id" | "sendGeneration">, email: string): string {
  const h = createHash("sha256").update(email.toLowerCase()).digest("hex").slice(0, 16);
  return `notification/${n.id}/g${n.sendGeneration}/${h}`;
}

/** Resend HTTP 응답 나누기(본문은 id·name만 읽는다). */
export function classifyResendResponse(status: number, body: unknown): TransportResult {
  if (status >= 200 && status < 300) {
    const id = isRecord(body) && typeof body.id === "string" && body.id.length >= 1 && body.id.length <= 200 ? body.id : null;
    return id ? { kind: "sent", id } : { kind: "retry", code: "RESEND_NO_ID" };
  }
  if (status === 401 || status === 403) return { kind: "config", code: `RESEND_${status}` };
  if (status === 409) {
    // 같은 키에 다른 내용 → 같은 글을 만들 수 없게 바뀐 것(받는 사람 주소 변경 등): 자동으로 고칠 수 없으니 fail.
    // 같은 키 요청이 아직 처리 중(concurrent_idempotent_requests 등) → 잠시 뒤 같은 키로 다시.
    const name = isRecord(body) && typeof body.name === "string" ? body.name : "";
    return name === "invalid_idempotent_request" ? { kind: "fail", code: "RESEND_IDEMPOTENCY_MISMATCH" } : { kind: "retry", code: "RESEND_409" };
  }
  if (status === 429 || status >= 500) return { kind: "retry", code: `RESEND_${status}` };
  return { kind: "fail", code: `RESEND_${status}` };
}

/** Resend 전송기. fetch를 주입받는다(시험은 모의 fetch, 실제 발송은 이 파일에서 하지 않음). 시간 넘으면 retry. */
export function resendTransport(apiKey: string, fetchImpl: typeof fetch, timeoutMs = SENDER_REQUEST_TIMEOUT_MS): Transport {
  return async (mail) => {
    let res: Response;
    try {
      res = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": mail.idempotencyKey },
        body: JSON.stringify({ from: mail.from, to: mail.to, subject: mail.subject, text: mail.text }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      return { kind: "retry", code: e instanceof Error && e.name === "TimeoutError" ? "RESEND_TIMEOUT" : "RESEND_NETWORK" };
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return classifyResendResponse(res.status, body);
  };
}

type Done = "sent" | "retry" | "failed" | "released" | "lease_lost";

async function complete(client: SenderRpc, n: ClaimedNotification, result: "sent" | "retry" | "fail" | "release", providerId: string | null, code: string | null): Promise<Done> {
  const { data, error } = await client.rpc("notification_sender_complete", {
    p_id: n.id, p_claim_token: n.claimToken, p_result: result, p_provider_message_id: providerId, p_error: code,
  });
  if (error || !isRecord(data)) throw new Error("complete failed");
  if (data.ok !== true) return "lease_lost";
  if (result === "release") return "released";
  return data.status === "sent" ? "sent" : data.status === "failed" ? "failed" : "retry";
}

/** 한 알림의 받는 사람 모두에게 한 명씩. 설정 문제가 보이면 거기서 멈춘다. 순서: config > fail > retry > sent. */
async function sendOne(deps: SenderDeps & { from: string; siteUrl: string; transport: Transport }, n: ClaimedNotification): Promise<TransportResult> {
  const { subject, text } = buildNotificationEmail(n, deps.siteUrl);
  const ids: string[] = [];
  let fail: TransportResult | null = null;
  let retry: TransportResult | null = null;
  for (const email of n.recipients) {
    const out = await deps.transport({ from: deps.from, to: [email], subject, text, idempotencyKey: idempotencyKeyOf(n, email) });
    if (out.kind === "config") return out;
    if (out.kind === "sent") ids.push(out.id);
    else if (out.kind === "fail") fail ??= out;
    else retry ??= out;
  }
  if (fail) return fail;
  if (retry) return retry;
  return { kind: "sent", id: ids[0]! };
}

/** 한 번 실행: 최대 max개(1~50, 기본 10). 알림마다 따로 기록하고, 설정 문제·시간 예산이면 남은 알림 점유를 풀고 멈춘다. */
export async function runNotificationSender(deps: SenderDeps, opts: { max?: number; budgetMs?: number } = {}): Promise<SenderRunResult> {
  if (!deps.enabled) return { status: "disabled" };
  if (!validFrom(deps.from) || !deps.siteUrl || !/^https:\/\/[^\s/]+/.test(deps.siteUrl) || !deps.transport) return { status: "not_configured" };
  const client = deps.getClient();
  if (!client) return { status: "not_configured" };
  const max = opts.max ?? SENDER_DEFAULT_MAX;
  const budget = opts.budgetMs ?? SENDER_BUDGET_MS;
  if (!Number.isSafeInteger(max) || max < 1 || max > 50 || !Number.isSafeInteger(budget) || budget < 1) return { status: "error" };
  const now = deps.now ?? Date.now;
  const started = now();
  const ready = { ...deps, from: deps.from, siteUrl: deps.siteUrl, transport: deps.transport };

  const claim = await client.rpc("notification_sender_claim", { p_limit: max });
  if (claim.error || !Array.isArray(claim.data)) return { status: "error" };
  const items = claim.data.map(parseClaimed).filter((x): x is ClaimedNotification => x !== null);
  const r = { claimed: items.length, sent: 0, retry: 0, failed: 0, released: 0, leaseLost: 0, stoppedOnConfig: false, stoppedOnBudget: false };
  const count = (o: Done) => { if (o === "lease_lost") r.leaseLost += 1; else r[o] += 1; };

  try {
    for (const n of items) {
      if (!r.stoppedOnConfig && !r.stoppedOnBudget && now() - started > budget) r.stoppedOnBudget = true;
      if (r.stoppedOnConfig || r.stoppedOnBudget) {
        count(await complete(client, n, "release", null, null));
        continue;
      }
      if (n.recipients.length === 0) {
        count(await complete(client, n, "fail", null, "NO_RECIPIENT"));
        continue;
      }
      // R3: 첫 외부 요청 전에 이 세대의 처음 보낸 시각을 DB에 확정. 실패·점유 잃음·키 만료면 보내지 않는다.
      const mark = await client.rpc("notification_sender_mark_attempt", { p_id: n.id, p_claim_token: n.claimToken });
      if (mark.error || !isRecord(mark.data)) throw new Error("mark failed");
      if (mark.data.ok !== true) {
        if (mark.data.code === "IDEMPOTENCY_EXPIRED") r.failed += 1;
        else r.leaseLost += 1;
        continue;
      }
      const out = await sendOne(ready, n);
      if (out.kind === "sent") count(await complete(client, n, "sent", out.id, null));
      else if (out.kind === "retry") count(await complete(client, n, "retry", null, out.code));
      else if (out.kind === "fail") count(await complete(client, n, "fail", null, out.code));
      else {
        r.stoppedOnConfig = true;
        count(await complete(client, n, "release", null, null));
      }
    }
  } catch {
    return { status: "error" };
  }
  return { status: "ok", ...r };
}
