/**
 * BE-STRAVA-ADMIN 흐름(순수, 시험 대상). 설계: results/BE-STRAVA-ADMIN-DESIGN-20261209-CC-BACKEND-01.md
 *
 * 금지선(결정 DEC-STRAVA-ADMIN-ONLY)
 * - 이 모듈과 service.ts는 관리자 훈련 화면·/api/admin/strava·/api/strava/webhook에서만 import한다(시험이 import 경계를 본다).
 *   공개 화면·공개 피드·발행·AI·키트 코드에서 부르지 않는다.
 * - 활동은 허용 칸(종류·날짜·거리·시간·상승·비공개 여부)만 저장한다. 이름·설명·지도·좌표·심박은 받아도 버린다.
 * - 값은 연결한 관리자 본인에게만(DB 함수가 다시 확인). 토큰·secret은 로그·응답·감사 기록에 싣지 않는다.
 * - 바깥 호출은 deps.fetch로만(시험은 가짜 fetch, 실제 Strava 호출 0).
 */
import type { ActorResult } from "../distribution/actor-core";
import type { KeyringResult } from "../distribution/connections/crypto";
import type { RpcClient } from "../distribution/write-runner";
import {
  checkWebhookVerifyToken,
  decryptTokens,
  encryptTokens,
  signState,
  verifyState,
  webhookVerifyToken,
  type StravaEnvelope,
  type StravaTokens,
} from "./crypto";

export const STRAVA_AUTHORIZE_URL = "https://www.strava.com/oauth/authorize";
export const STRAVA_TOKEN_URL = "https://www.strava.com/oauth/token";
export const STRAVA_REVOKE_URL = "https://www.strava.com/oauth/revoke";
export const STRAVA_DEAUTHORIZE_URL = "https://www.strava.com/oauth/deauthorize";
export const STRAVA_API = "https://www.strava.com/api/v3";
export const STRAVA_SCOPE = "activity:read_all";
export const STRAVA_CALLBACK_PATH = "/api/admin/strava/callback";
export const STRAVA_WEBHOOK_PATH = "/api/strava/webhook";
export const STRAVA_ADMIN_PAGE = "/admin/training";

/** 자전거 6종(Master 판단 4). 전기·실내는 이름표로 구분. */
export const STRAVA_SPORT_TYPES = ["Ride", "MountainBikeRide", "GravelRide", "EBikeRide", "EMountainBikeRide", "VirtualRide"] as const;
export type StravaSportType = (typeof STRAVA_SPORT_TYPES)[number];
export const STRAVA_SPORT_LABEL: Readonly<Record<StravaSportType, string>> = Object.freeze({
  Ride: "자전거",
  MountainBikeRide: "산악 자전거",
  GravelRide: "그래블",
  EBikeRide: "전기 자전거",
  EMountainBikeRide: "전기 산악 자전거",
  VirtualRide: "실내 자전거",
});
export function isStravaSportType(v: unknown): v is StravaSportType {
  return typeof v === "string" && (STRAVA_SPORT_TYPES as readonly string[]).includes(v);
}

export const STRAVA_RPC = Object.freeze({
  status: "strava_admin_status",
  overview: "strava_admin_overview",
  disconnect: "strava_admin_disconnect",
  save: "strava_service_save_connection",
  readToken: "strava_service_read_token",
  rotate: "strava_service_rotate_token",
  markReauth: "strava_service_mark_reauth",
  note: "strava_service_note",
  put: "strava_service_put_activity",
  prune: "strava_service_prune_window",
  receive: "strava_service_receive_event",
  deauthorize: "strava_service_deauthorize",
  claim: "strava_service_claim_events",
  finish: "strava_service_finish_event",
  purge: "strava_service_purge",
  ticket: "strava_service_fetch_ticket",
} as const);

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

export type StravaAppKeys = { clientId: string; clientSecret: string };
export type StravaDeps = {
  resolveActor: () => Promise<ActorResult>;
  getClient: () => RpcClient | null;
  getKeyring: () => KeyringResult;
  /** 키 저장소(등록 키 → 없으면 서버 환경값). 없으면 null. */
  readAppKeys: () => Promise<StravaAppKeys | null>;
  fetch: FetchLike;
  /** NEXT_PUBLIC_SITE_URL의 origin(https). 없으면 연결·구독 안 함. */
  siteOrigin: string | null;
  now: () => Date;
  /** 실패 이유 한 줄(단계 이름·응답 번호만, 토큰·키·활동 내용은 넣지 않음). 없으면 남기지 않음. */
  log?: (line: string) => void;
};

/** 주인님 12-10 "실패이유도 기록해도 되": 받기·토큰 실패 단계를 운영 기록에 남긴다. 단계는 아래 목록만, 번호는 정수만. */
export const STRAVA_FAIL_STAGES = [
  "token_row",
  "keyring",
  "decrypt",
  "app_keys",
  "refresh_unreachable",
  "refresh_status",
  "refresh_parse",
  "refresh_save",
  "list_unreachable",
  "list_body",
  "list_status",
] as const;
export type StravaFailStage = (typeof STRAVA_FAIL_STAGES)[number];
export function stravaFailLine(stage: StravaFailStage, status?: number, errors?: readonly string[]): string {
  const st = typeof status === "number" && Number.isSafeInteger(status) ? ` status=${status}` : "";
  const er = errors && errors.length ? ` errors=${errors.join(",")}` : "";
  return `[strava] sync_failed stage=${stage}${st}${er}`;
}

/** Strava 실패 응답의 errors 배열에서 고정 오류 이름(resource/field/code)만 꺼낸다.
 *  예: Application/Status/Inactive, AccessToken/activity:read_permission/missing.
 *  영문·숫자·_ : . - 만, 칸마다 40자, 최대 3개. 그 밖의 글(message 등)은 버린다. */
const ERR_TOKEN = /^[A-Za-z0-9_:.-]{1,40}$/;
export function stravaErrorCodes(body: unknown): string[] {
  if (!isObj(body) || !Array.isArray(body.errors)) return [];
  const out: string[] = [];
  for (const e of body.errors.slice(0, 3)) {
    if (!isObj(e)) continue;
    const parts = [e.resource, e.field, e.code].map((v) => (typeof v === "string" && ERR_TOKEN.test(v) ? v : "?"));
    if (parts.every((p) => p === "?")) continue;
    out.push(parts.join("/"));
  }
  return out;
}
function logFail(deps: StravaDeps, stage: StravaFailStage, status?: number, errors?: readonly string[]): void {
  try {
    deps.log?.(stravaFailLine(stage, status, errors));
  } catch {
    // 기록 실패는 무시
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const POS_ID = /^[1-9][0-9]{0,18}$/;
const idText = (v: unknown): string | null => {
  const s = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : typeof v === "string" ? v : "";
  return POS_ID.test(s) ? s : null;
};
const TIMEOUT_MS = 8000;

// ---------------------------------------------------------------- 받은 값 검사
export type TokenResponse = { tokens: StravaTokens; expiresAt: Date; athleteId: string | null };
/** /oauth/token 응답 → 토큰·만료·선수 번호만(이름·사진 등 선수 칸은 버림). */
export function parseTokenResponse(v: unknown): TokenResponse | null {
  if (!isObj(v) || typeof v.access_token !== "string" || typeof v.refresh_token !== "string" || !Number.isSafeInteger(v.expires_at)) return null;
  if (!/^[\x21-\x7e]{10,512}$/.test(v.access_token) || !/^[\x21-\x7e]{10,512}$/.test(v.refresh_token)) return null;
  const athleteId = isObj(v.athlete) ? idText(v.athlete.id) : null;
  return { tokens: { access: v.access_token, refresh: v.refresh_token }, expiresAt: new Date((v.expires_at as number) * 1000), athleteId };
}

export type ActivityRow = {
  activityId: string;
  athleteId: string;
  sportType: string;
  startDateLocal: string;
  startAt: string;
  distanceM: number;
  movingTimeS: number;
  elevationGainM: number;
  isPrivate: boolean;
  /** Strava visibility 그대로(everyone·followers_only·only_me). 모르는 값·없음은 null(공개 홈에 안 나감). */
  visibility: StravaVisibility | null;
};
export type StravaVisibility = "everyone" | "followers_only" | "only_me";
const VISIBILITY: readonly string[] = ["everyone", "followers_only", "only_me"];
const DATE_PREFIX = /^(\d{4}-\d{2}-\d{2})T/;
const round = (v: unknown, max: number): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(max, Math.round(v)) : null;
/** 활동(요약·상세 공통) → 허용 칸만. 모양이 다르면 null. */
export function parseActivity(v: unknown): ActivityRow | null {
  if (!isObj(v)) return null;
  const activityId = idText(v.id);
  const athleteId = isObj(v.athlete) ? idText(v.athlete.id) : null;
  const sport = typeof v.sport_type === "string" ? v.sport_type : typeof v.type === "string" ? v.type : null;
  const local = typeof v.start_date_local === "string" ? DATE_PREFIX.exec(v.start_date_local)?.[1] : undefined;
  const startAt = typeof v.start_date === "string" && Number.isFinite(Date.parse(v.start_date)) ? new Date(v.start_date).toISOString() : null;
  const distance = round(v.distance, 2_000_000);
  const moving = round(v.moving_time, 2_592_000);
  const elev = round(v.total_elevation_gain ?? 0, 100_000);
  if (!activityId || !athleteId || !sport || !local || !startAt || distance === null || moving === null || elev === null) return null;
  return { activityId, athleteId, sportType: sport, startDateLocal: local, startAt, distanceM: distance, movingTimeS: moving, elevationGainM: elev, isPrivate: v.private === true,
    visibility: typeof v.visibility === "string" && VISIBILITY.includes(v.visibility) ? (v.visibility as StravaVisibility) : null };
}

export type WebhookEvent = {
  objectType: string;
  objectId: string;
  aspectType: string;
  ownerId: string;
  subscriptionId: string;
  eventTime: number;
  authorizedFalse: boolean;
};
export function parseWebhookEvent(v: unknown): WebhookEvent | null {
  if (!isObj(v)) return null;
  const objectId = idText(v.object_id);
  const ownerId = idText(v.owner_id);
  const subscriptionId = idText(v.subscription_id);
  if (typeof v.object_type !== "string" || typeof v.aspect_type !== "string" || !objectId || !ownerId || !subscriptionId) return null;
  if (!Number.isSafeInteger(v.event_time) || (v.event_time as number) <= 0) return null;
  const updates = isObj(v.updates) ? v.updates : {};
  return {
    objectType: v.object_type,
    objectId,
    aspectType: v.aspect_type,
    ownerId,
    subscriptionId,
    eventTime: v.event_time as number,
    authorizedFalse: updates.authorized === "false" || updates.authorized === false,
  };
}

/** X-ReadRateLimit-Usage/Limit("15분,일") → 멈출 때까지 시각(없으면 null). 80% 넘으면 다음 15분 경계까지. */
export function rateLimitPause(status: number, headers: { get(name: string): string | null }, now: Date): Date | null {
  const pair = (name: string) => {
    const m = /^(\d+),(\d+)$/.exec((headers.get(name) ?? "").trim());
    return m ? [Number(m[1]), Number(m[2])] : null;
  };
  const usage = pair("x-readratelimit-usage") ?? pair("x-ratelimit-usage");
  const limit = pair("x-readratelimit-limit") ?? pair("x-ratelimit-limit");
  const nextQuarter = new Date(now);
  nextQuarter.setUTCSeconds(0, 0);
  nextQuarter.setUTCMinutes(Math.floor(now.getUTCMinutes() / 15) * 15 + 15);
  const nextUtcDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  if (usage && limit && usage[1]! >= limit[1]!) return nextUtcDay;
  if (status === 429) return nextQuarter;
  if (usage && limit && usage[0]! >= limit[0]! * 0.8) return nextQuarter;
  return null;
}

// ---------------------------------------------------------------- 공통
type Rpc = { data: unknown; error: unknown };
async function rpc(client: RpcClient, fn: string, params: Record<string, unknown>): Promise<Rpc> {
  try {
    const r = await client.rpc(fn, params);
    return { data: r.data, error: r.error };
  } catch {
    return { data: null, error: { message: "rpc failed" } };
  }
}
async function call(deps: StravaDeps, url: string, init: Parameters<FetchLike>[1]) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    return await deps.fetch(url, { ...init, signal: ac.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const FORM_HEADERS = { "content-type": "application/x-www-form-urlencoded" };

type TokenRow = {
  ownerUserId: string;
  athleteId: string;
  state: string;
  envelope: StravaEnvelope;
  expiresAt: Date;
  version: number;
  subscriptionId: string | null;
  rateLimitedUntil: Date | null;
  lastSyncAt: Date | null;
};
async function readTokenRow(client: RpcClient): Promise<TokenRow | null | "error"> {
  const r = await rpc(client, STRAVA_RPC.readToken, {});
  if (r.error || !Array.isArray(r.data)) return "error";
  const row = r.data[0];
  if (!isObj(row)) return null;
  const athleteId = idText(row.athlete_id);
  if (!athleteId || typeof row.owner_user_id !== "string") return "error";
  const d = (v: unknown) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(v) : v instanceof Date ? v : null);
  const expiresAt = d(row.expires_at);
  if (!expiresAt) return "error";
  return {
    ownerUserId: row.owner_user_id.toLowerCase(),
    athleteId,
    state: String(row.state),
    envelope: { keyVersion: Number(row.key_version), aadVersion: 1, ciphertext: String(row.ciphertext ?? ""), nonce: String(row.nonce ?? ""), tag: String(row.auth_tag ?? "") },
    expiresAt,
    version: Number(row.version),
    subscriptionId: idText(row.subscription_id),
    rateLimitedUntil: d(row.rate_limited_until),
    lastSyncAt: d(row.last_sync_at),
  };
}

// ---------------------------------------------------------------- 연결 시작
export type ConnectResult =
  | "connected"
  | "limited_scope"
  | "cancelled"
  | "invalid_state"
  | "denied"
  | "not_ready"
  | "keys_missing"
  | "connected_other"
  | "scope_missing"
  | "exchange_failed"
  | "conflict";

export async function startConnect(deps: StravaDeps): Promise<{ kind: "redirect"; url: string; cookieValue: string } | { kind: "result"; result: ConnectResult }> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return { kind: "result", result: "denied" };
  const client = deps.getClient();
  const k = deps.getKeyring();
  if (!client || k.status !== "ok" || !deps.siteOrigin) return { kind: "result", result: "not_ready" };
  const keys = await deps.readAppKeys();
  if (!keys) return { kind: "result", result: "keys_missing" };
  const st = await rpc(client, STRAVA_RPC.status, { p_actor_id: actor.actorId });
  if (st.error || !isObj(st.data)) return { kind: "result", result: "not_ready" };
  if (st.data.state === "connected_other") return { kind: "result", result: "connected_other" };
  const { state, cookieValue } = signState(k.keyring, actor.actorId, deps.now());
  const q = new URLSearchParams({
    client_id: keys.clientId,
    redirect_uri: `${deps.siteOrigin}${STRAVA_CALLBACK_PATH}`,
    response_type: "code",
    approval_prompt: "auto",
    scope: STRAVA_SCOPE,
    state,
  });
  return { kind: "redirect", url: `${STRAVA_AUTHORIZE_URL}?${q.toString()}`, cookieValue };
}

// ---------------------------------------------------------------- 콜백
export async function finishConnect(
  deps: StravaDeps,
  input: { code: string | null; state: string | null; scope: string | null; error: string | null; cookie: string | null },
): Promise<ConnectResult> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return "denied";
  const client = deps.getClient();
  const k = deps.getKeyring();
  if (!client || k.status !== "ok") return "not_ready";
  if (!verifyState(k.keyring, input.cookie, input.state, actor.actorId, deps.now())) return "invalid_state";
  if (input.error) return "cancelled";
  if (typeof input.code !== "string" || !/^[A-Za-z0-9]{10,200}$/.test(input.code)) return "invalid_state";
  const scopes = (input.scope ?? "").split(",").map((s) => s.trim());
  const readAll = scopes.includes("activity:read_all");
  if (!readAll && !scopes.includes("activity:read")) return "scope_missing";
  const keys = await deps.readAppKeys();
  if (!keys) return "keys_missing";
  const res = await call(deps, STRAVA_TOKEN_URL, {
    method: "POST",
    headers: FORM_HEADERS,
    body: form({ client_id: keys.clientId, client_secret: keys.clientSecret, code: input.code, grant_type: "authorization_code" }),
  });
  if (!res || !res.ok) return "exchange_failed";
  let parsed: TokenResponse | null = null;
  try {
    parsed = parseTokenResponse(await res.json());
  } catch {
    parsed = null;
  }
  if (!parsed || !parsed.athleteId) return "exchange_failed";
  const env = encryptTokens(k.keyring, { athleteId: parsed.athleteId, ownerUserId: actor.actorId }, parsed.tokens);
  const saved = await rpc(client, STRAVA_RPC.save, {
    p_actor_id: actor.actorId,
    p_athlete_id: parsed.athleteId,
    p_scope: readAll ? "activity:read_all" : "activity:read",
    p_state: readAll ? "connected" : "limited_scope",
    p_key_version: env.keyVersion,
    p_aad_version: env.aadVersion,
    p_ciphertext: env.ciphertext,
    p_nonce: env.nonce,
    p_auth_tag: env.tag,
    p_expires_at: parsed.expiresAt.toISOString(),
  });
  if (saved.error || !isObj(saved.data)) {
    await revokeRemote(deps, keys, parsed.tokens);
    return "not_ready";
  }
  if (saved.data.ok !== true) {
    // 다른 관리자가 이미 연결: 방금 받은 토큰은 쓰지 않고 바로 철회
    await revokeRemote(deps, keys, parsed.tokens);
    return "conflict";
  }
  await ensureSubscription(deps, client, keys, k.keyring);
  return readAll ? "connected" : "limited_scope";
}

/** 웹훅 구독: 있으면 번호만 적고, 없으면 만든다(앱당 1개). 다른 주소의 구독이 있으면 건드리지 않는다. */
export async function ensureSubscription(
  deps: StravaDeps,
  client: RpcClient,
  keys: StravaAppKeys,
  keyring: Extract<KeyringResult, { status: "ok" }>["keyring"],
): Promise<"noted" | "created" | "other_callback" | "failed"> {
  if (!deps.siteOrigin) return "failed";
  const callback = `${deps.siteOrigin}${STRAVA_WEBHOOK_PATH}`;
  const q = new URLSearchParams({ client_id: keys.clientId, client_secret: keys.clientSecret });
  const list = await call(deps, `${STRAVA_API}/push_subscriptions?${q.toString()}`, { method: "GET" });
  if (!list || !list.ok) return "failed";
  let rows: unknown;
  try {
    rows = await list.json();
  } catch {
    return "failed";
  }
  if (Array.isArray(rows) && rows.length > 0) {
    const mine = rows.find((r) => isObj(r) && r.callback_url === callback);
    const id = isObj(mine) ? idText(mine.id) : null;
    if (!id) return "other_callback";
    await rpc(client, STRAVA_RPC.note, { p_synced: false, p_rate_limited_until: null, p_subscription_id: id });
    return "noted";
  }
  const made = await call(deps, `${STRAVA_API}/push_subscriptions`, {
    method: "POST",
    headers: FORM_HEADERS,
    body: form({ client_id: keys.clientId, client_secret: keys.clientSecret, callback_url: callback, verify_token: webhookVerifyToken(keyring) }),
  });
  if (!made || !made.ok) return "failed";
  let body: unknown;
  try {
    body = await made.json();
  } catch {
    return "failed";
  }
  const id = isObj(body) ? idText(body.id) : null;
  if (!id) return "failed";
  await rpc(client, STRAVA_RPC.note, { p_synced: false, p_rate_limited_until: null, p_subscription_id: id });
  return "created";
}

async function revokeRemote(deps: StravaDeps, keys: StravaAppKeys, tokens: StravaTokens): Promise<"revoked" | "deauthorized" | "failed"> {
  const basic = Buffer.from(`${keys.clientId}:${keys.clientSecret}`, "utf8").toString("base64");
  const r = await call(deps, STRAVA_REVOKE_URL, {
    method: "POST",
    headers: { ...FORM_HEADERS, authorization: `Basic ${basic}` },
    body: form({ token: tokens.refresh }),
  });
  if (r && r.ok) return "revoked";
  const d = await call(deps, STRAVA_DEAUTHORIZE_URL, { method: "POST", headers: FORM_HEADERS, body: form({ access_token: tokens.access }) });
  return d && d.ok ? "deauthorized" : "failed";
}

// ---------------------------------------------------------------- 토큰
type TokenOutcome = { kind: "ok"; token: string; row: TokenRow } | { kind: "rejected"; row: TokenRow } | { kind: "none" };

/** 쓸 수 있는 access token(필요하면 갱신). 갱신이 거절되면 다시 연결 필요로 표시하고 null. */
export async function accessToken(deps: StravaDeps, client: RpcClient): Promise<{ token: string; row: TokenRow } | null> {
  const r = await tokenFor(deps, client, { force: false });
  return r.kind === "ok" ? { token: r.token, row: r.row } : null;
}

/** force면 만료가 멀어도 갱신을 한 번 요청한다(철회 확인용). 갱신 거절(400·401)은 "rejected". */
async function tokenFor(deps: StravaDeps, client: RpcClient, opts: { force: boolean }): Promise<TokenOutcome> {
  const k = deps.getKeyring();
  if (k.status !== "ok") {
    logFail(deps, "keyring");
    return { kind: "none" };
  }
  let force = opts.force;
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await readTokenRow(client);
    if (!row || row === "error") {
      logFail(deps, "token_row");
      return { kind: "none" };
    }
    if (row.state === "needs_reauth" && !force) return { kind: "none" };
    const binding = { athleteId: row.athleteId, ownerUserId: row.ownerUserId };
    const tokens = decryptTokens(k.keyring, binding, row.envelope);
    if (!tokens) {
      logFail(deps, "decrypt");
      return { kind: "none" };
    }
    if (!force && row.expiresAt.getTime() - deps.now().getTime() > 10 * 60 * 1000) return { kind: "ok", token: tokens.access, row };
    const keys = await deps.readAppKeys();
    if (!keys) {
      logFail(deps, "app_keys");
      return { kind: "none" };
    }
    const res = await call(deps, STRAVA_TOKEN_URL, {
      method: "POST",
      headers: FORM_HEADERS,
      body: form({ client_id: keys.clientId, client_secret: keys.clientSecret, grant_type: "refresh_token", refresh_token: tokens.refresh }),
    });
    if (!res) {
      logFail(deps, "refresh_unreachable");
      return { kind: "none" };
    }
    if (res.status === 400 || res.status === 401) {
      logFail(deps, "refresh_status", res.status);
      await rpc(client, STRAVA_RPC.markReauth, { p_expected_version: row.version });
      return { kind: "rejected", row };
    }
    let parsed: TokenResponse | null = null;
    try {
      parsed = res.ok ? parseTokenResponse(await res.json()) : null;
    } catch {
      parsed = null;
    }
    if (!parsed) {
      logFail(deps, res.ok ? "refresh_parse" : "refresh_status", res.status);
      return { kind: "none" };
    }
    // refresh token은 응답마다 바뀔 수 있어 매번 저장(옛 것은 바로 무효일 수 있음)
    const env = encryptTokens(k.keyring, binding, parsed.tokens);
    const saved = await rpc(client, STRAVA_RPC.rotate, {
      p_expected_version: row.version,
      p_key_version: env.keyVersion,
      p_aad_version: env.aadVersion,
      p_ciphertext: env.ciphertext,
      p_nonce: env.nonce,
      p_auth_tag: env.tag,
      p_expires_at: parsed.expiresAt.toISOString(),
    });
    if (isObj(saved.data) && saved.data.ok === true) return { kind: "ok", token: parsed.tokens.access, row: { ...row, version: Number(saved.data.version) } };
    if (isObj(saved.data) && saved.data.code === "CONFLICT") {
      force = false; // 다른 처리가 먼저 갱신 → 다시 읽어 그 토큰을 씀(갱신이 됐으니 철회 아님)
      continue;
    }
    logFail(deps, "refresh_save");
    return { kind: "none" };
  }
  return { kind: "none" };
}

/**
 * 철회 이벤트 확인(웹훅 응답 뒤 after에서 바로). Strava 이벤트에는 서명이 없어서, 토큰 갱신을 한 번 요청해
 * 거절(400·401)될 때만 실제 철회로 보고 지운다. 갱신되면 철회가 아님(새 토큰 저장), Strava에 닿지 못하면 지우지 않는다.
 */
export async function verifyDeauth(deps: StravaDeps, athleteId: string): Promise<"deauthorized" | "still_authorized" | "unverified" | "ignored"> {
  const client = deps.getClient();
  if (!client) return "unverified";
  const row = await readTokenRow(client);
  if (!row || row === "error") return "unverified";
  if (row.athleteId !== athleteId) return "ignored";
  const r = await tokenFor(deps, client, { force: true });
  if (r.kind === "ok") return "still_authorized";
  if (r.kind === "none") return "unverified";
  const d = await rpc(client, STRAVA_RPC.deauthorize, { p_athlete_id: athleteId });
  return !d.error && d.data === true ? "deauthorized" : "unverified";
}

async function apiGet(deps: StravaDeps, client: RpcClient, token: string, path: string): Promise<{ status: number; body: unknown; errors?: string[] } | null> {
  const res = await call(deps, `${STRAVA_API}${path}`, { method: "GET", headers: { authorization: `Bearer ${token}` } });
  if (!res) return null;
  const pause = rateLimitPause(res.status, res.headers, deps.now());
  if (pause) await rpc(client, STRAVA_RPC.note, { p_synced: false, p_rate_limited_until: pause.toISOString(), p_subscription_id: null });
  let body: unknown = null;
  if (res.ok) {
    try {
      body = await res.json();
    } catch {
      // 본문 형식 오류: 응답은 왔으므로 null(닿지 못함) 대신 상태 번호와 빈 본문을 돌려준다.
      // 받기는 list_body로 실패, 대기열 상세는 parseActivity(null)=null이라 전과 같이 실패로 센다.
      return { status: res.status, body: null };
    }
  } else if (res.status !== 429) {
    // 실패 응답: 본문은 돌려주지 않고 고정 오류 이름만 꺼낸다(진단 기록용).
    try {
      return { status: res.status, body: null, errors: stravaErrorCodes(await res.json()) };
    } catch {
      return { status: res.status, body: null, errors: [] };
    }
  }
  return { status: res.status, body };
}

/**
 * 수집 표(HOME-STRAVA R2): Strava에 묻기 전에 DB에서 번호를 받는다. 웹훅 무효화가 이 번호보다 뒤면 그 응답은 공개를 되살리지 못한다.
 * 받지 못하면 null(그 응답은 공개 근거가 되지 않는다).
 */
async function fetchTicket(client: RpcClient): Promise<number | string | null> {
  const r = await rpc(client, STRAVA_RPC.ticket, {});
  if (r.error) return null;
  if (typeof r.data === "number" && Number.isSafeInteger(r.data) && r.data > 0) return r.data;
  if (typeof r.data === "string" && /^[1-9]\d{0,18}$/.test(r.data)) return r.data;
  return null;
}

async function putActivity(client: RpcClient, a: ActivityRow, ticket: number | string | null): Promise<string> {
  const r = await rpc(client, STRAVA_RPC.put, {
    p_athlete_id: a.athleteId,
    p_activity_id: a.activityId,
    p_sport_type: isStravaSportType(a.sportType) ? a.sportType : null,
    p_start_date_local: a.startDateLocal,
    p_start_at: a.startAt,
    p_distance_m: a.distanceM,
    p_moving_time_s: a.movingTimeS,
    p_elevation_gain_m: a.elevationGainM,
    p_is_private: a.isPrivate,
    p_visibility: a.visibility,
    p_fetch_ticket: ticket,
  });
  return typeof r.data === "string" ? r.data : "failed";
}

// ---------------------------------------------------------------- 받기
export type SyncResult = "synced" | "skipped_recent" | "rate_limited" | "not_connected" | "needs_reauth" | "failed";

/** 최근 7일 목록 한 번 + 대기열. force면 15분, 아니면 1시간 안에 받았으면 건너뜀. 연결한 관리자 흐름에서만 부른다. */
export async function syncRecent(deps: StravaDeps, client: RpcClient, opts: { force: boolean }): Promise<SyncResult> {
  const row = await readTokenRow(client);
  if (row === "error") {
    logFail(deps, "token_row");
    return "failed";
  }
  if (!row) return "not_connected";
  if (row.state === "needs_reauth") return "needs_reauth";
  const now = deps.now();
  if (row.rateLimitedUntil && row.rateLimitedUntil > now) return "rate_limited";
  const gap = opts.force ? 15 * 60 * 1000 : 60 * 60 * 1000;
  if (row.lastSyncAt && now.getTime() - row.lastSyncAt.getTime() < gap) return "skipped_recent";
  // R3: 번호를 토큰 읽기보다 먼저 받는다. 그 사이 재연결되면 이 번호는 새 연결 하한 이하라 저장이 막힌다(stale).
  const ticket = await fetchTicket(client);
  const t = await accessToken(deps, client);
  if (!t) {
    const after = await readTokenRow(client);
    return after && after !== "error" && after.state === "needs_reauth" ? "needs_reauth" : "failed";
  }
  const from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const r = await apiGet(deps, client, t.token, `/athlete/activities?after=${Math.floor(from.getTime() / 1000)}&per_page=50&page=1`);
  if (!r) {
    logFail(deps, "list_unreachable");
    return "failed";
  }
  if (r.status === 429) return "rate_limited";
  if (r.status === 401) {
    await rpc(client, STRAVA_RPC.markReauth, { p_expected_version: t.row.version });
    return "needs_reauth";
  }
  if (r.status !== 200 || !Array.isArray(r.body)) {
    logFail(deps, r.status !== 200 ? "list_status" : "list_body", r.status, r.errors);
    return "failed";
  }
  const keep: string[] = [];
  for (const raw of r.body) {
    const a = parseActivity(raw);
    if (!a || a.athleteId !== t.row.athleteId) continue;
    keep.push(a.activityId);
    if (isStravaSportType(a.sportType)) await putActivity(client, a, ticket);
  }
  // 50개를 꽉 채웠으면 더 있을 수 있어 지우기 보정은 하지 않는다(다음 받기·웹훅·7일 정리에 맡김)
  if (r.body.length < 50) await rpc(client, STRAVA_RPC.prune, { p_athlete_id: t.row.athleteId, p_from: from.toISOString(), p_keep: keep });
  await rpc(client, STRAVA_RPC.note, { p_synced: true, p_rate_limited_until: null, p_subscription_id: null });
  await processEvents(deps, client, 5);
  return "synced";
}

/** 대기열(생김·바뀜) 처리: 활동 상세 한 번씩. 없어졌으면(404) 지움. */
export async function processEvents(deps: StravaDeps, client: RpcClient, limit: number): Promise<{ done: number; failed: number }> {
  const claimed = await rpc(client, STRAVA_RPC.claim, { p_limit: limit });
  if (claimed.error || !Array.isArray(claimed.data) || claimed.data.length === 0) return { done: 0, failed: 0 };
  let done = 0;
  let failed = 0;
  for (const e of claimed.data) {
    if (!isObj(e)) continue;
    const id = idText(e.id);
    const objectId = idText(e.object_id);
    if (!id || !objectId) {
      failed++;
      continue;
    }
    // R3: 건마다 번호를 먼저 받고 그다음 토큰을 읽는다(토큰 읽은 뒤 재연결되면 번호가 새 연결 하한 이하라 막힘).
    const ticket = await fetchTicket(client);
    const t = await accessToken(deps, client);
    if (!t) {
      failed++;
      continue;
    }
    const r = await apiGet(deps, client, t.token, `/activities/${objectId}`);
    let ok = false;
    if (r && r.status === 404) {
      ok = (await putActivity(client, { activityId: objectId, athleteId: t.row.athleteId, sportType: "", startDateLocal: "1970-01-01", startAt: "1970-01-01T00:00:00.000Z", distanceM: 0, movingTimeS: 0, elevationGainM: 0, isPrivate: false, visibility: null }, ticket)) !== "failed";
    } else if (r && r.status === 200) {
      const a = parseActivity(r.body);
      ok = a !== null && a.athleteId === t.row.athleteId && (await putActivity(client, a, ticket)) !== "failed";
    }
    await rpc(client, STRAVA_RPC.finish, { p_id: id, p_ok: ok });
    if (ok) done++;
    else failed++;
  }
  return { done, failed };
}

// ---------------------------------------------------------------- 웹훅
export type WebhookReply = { status: number; body: unknown; queued?: boolean; verifyDeauth?: string };

export function handleWebhookGet(deps: StravaDeps, params: URLSearchParams): WebhookReply {
  const k = deps.getKeyring();
  const mode = params.get("hub.mode");
  const challenge = params.get("hub.challenge");
  if (k.status !== "ok" || mode !== "subscribe" || typeof challenge !== "string" || challenge.length < 1 || challenge.length > 255) {
    return { status: 403, body: { error: "forbidden" } };
  }
  if (!checkWebhookVerifyToken(k.keyring, params.get("hub.verify_token"))) return { status: 403, body: { error: "forbidden" } };
  return { status: 200, body: { "hub.challenge": challenge } };
}

export const WEBHOOK_MAX_BYTES = 4096;
/** 이벤트 받기. 맞지 않는 이벤트도 200(재시도 막기). 본문이 크면 413, 모양이 틀리면 400. */
export async function handleWebhookPost(deps: StravaDeps, rawBody: string): Promise<WebhookReply> {
  if (Buffer.byteLength(rawBody, "utf8") > WEBHOOK_MAX_BYTES) return { status: 413, body: { error: "too_large" } };
  let v: unknown;
  try {
    v = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: { error: "bad_request" } };
  }
  const e = parseWebhookEvent(v);
  if (!e) return { status: 400, body: { error: "bad_request" } };
  const client = deps.getClient();
  if (!client) return { status: 200, body: { ok: true } };
  const r = await rpc(client, STRAVA_RPC.receive, {
    p_object_type: e.objectType,
    p_object_id: e.objectId,
    p_aspect_type: e.aspectType,
    p_owner_id: e.ownerId,
    p_subscription_id: e.subscriptionId,
    p_event_time: e.eventTime,
    p_authorized_false: e.authorizedFalse,
  });
  if (r.error) return { status: 500, body: { error: "retry" } }; // Strava가 다시 보냄(최대 3번)
  const result = isObj(r.data) ? r.data.result : null;
  if (result === "verify_deauth" && isObj(r.data)) {
    const athlete = idText(r.data.athlete_id);
    return athlete ? { status: 200, body: { ok: true }, verifyDeauth: athlete } : { status: 200, body: { ok: true } };
  }
  return { status: 200, body: { ok: true }, queued: result === "queued" };
}

// ---------------------------------------------------------------- 연결 끊기
export type DisconnectResult = { status: "ok"; removed: boolean; remote: "revoked" | "deauthorized" | "failed" | "skipped" } | { status: "denied" | "invalid" | "not_ready" };

/** 로컬(토큰·활동·대기열) 먼저 지우고 커밋한 뒤 원격 철회. 원격이 실패해도 로컬은 비어 있다. */
export async function disconnect(deps: StravaDeps, reasonRaw: unknown): Promise<DisconnectResult> {
  const reason = typeof reasonRaw === "string" ? reasonRaw.trim() : "";
  if (!reason || reason.length > 500) return { status: "invalid" };
  const actor = await deps.resolveActor();
  if (!actor.ok) return { status: "denied" };
  const client = deps.getClient();
  if (!client) return { status: "not_ready" };
  const k = deps.getKeyring();
  let tokens: StravaTokens | null = null;
  const row = await readTokenRow(client);
  if (row && row !== "error" && k.status === "ok") tokens = decryptTokens(k.keyring, { athleteId: row.athleteId, ownerUserId: row.ownerUserId }, row.envelope);
  const r = await rpc(client, STRAVA_RPC.disconnect, { p_actor_id: actor.actorId, p_reason: reason });
  if (r.error) return { status: errCode(r.error) === "42501" ? "denied" : "not_ready" };
  if (isObj(r.data) && r.data.code === "FORBIDDEN") return { status: "denied" };
  if (!isObj(r.data) || r.data.ok !== true) return { status: "invalid" };
  const removed = r.data.removed === true;
  if (!tokens) return { status: "ok", removed, remote: "skipped" };
  const keys = await deps.readAppKeys();
  const remote = keys ? await revokeRemote(deps, keys, tokens) : "failed";
  return { status: "ok", removed, remote };
}

function errCode(e: unknown): string | null {
  return isObj(e) && typeof e.code === "string" ? e.code : null;
}

// ---------------------------------------------------------------- 관리자 화면 읽기
export type AdminView =
  | { status: "denied" | "error" }
  | {
      status: "ok";
      keysReady: boolean;
      storageReady: boolean;
      connection: Record<string, unknown>;
      overview: Record<string, unknown> | null;
      sync: SyncResult | null;
    };

/** 훈련 관리자 화면용. 연결한 본인이면 1시간에 한 번 목록을 받은 뒤 값을 읽는다. 다른 관리자는 상태만. */
export async function loadAdminView(deps: StravaDeps): Promise<AdminView> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return { status: "denied" };
  const client = deps.getClient();
  const k = deps.getKeyring();
  const keysReady = (await deps.readAppKeys()) !== null;
  if (!client) return { status: "ok", keysReady, storageReady: false, connection: { state: "not_connected" }, overview: null, sync: null };
  const st = await rpc(client, STRAVA_RPC.status, { p_actor_id: actor.actorId });
  if (st.error) return { status: errCode(st.error) === "42501" ? "denied" : "error" };
  if (!isObj(st.data)) return { status: "error" };
  const state = st.data.state;
  if (state === "not_connected" || state === "connected_other") {
    return { status: "ok", keysReady, storageReady: k.status === "ok", connection: st.data, overview: null, sync: null };
  }
  const sync = k.status === "ok" ? await syncRecent(deps, client, { force: false }) : null;
  const again = await rpc(client, STRAVA_RPC.status, { p_actor_id: actor.actorId });
  const ov = await rpc(client, STRAVA_RPC.overview, { p_actor_id: actor.actorId, p_days: 7 });
  if (ov.error || !isObj(ov.data)) return { status: "error" };
  return {
    status: "ok",
    keysReady,
    storageReady: k.status === "ok",
    connection: isObj(again.data) ? again.data : st.data,
    overview: ov.data.ok === true ? ov.data : null,
    sync,
  };
}

/** "지금 받기" 단추: 본인만(상태가 본인 값일 때), 15분에 한 번. */
export async function syncNow(deps: StravaDeps): Promise<SyncResult | "denied" | "not_ready"> {
  const actor = await deps.resolveActor();
  if (!actor.ok) return "denied";
  const client = deps.getClient();
  if (!client || deps.getKeyring().status !== "ok") return "not_ready";
  const st = await rpc(client, STRAVA_RPC.status, { p_actor_id: actor.actorId });
  if (!isObj(st.data)) return st.error && errCode(st.error) === "42501" ? "denied" : "not_ready";
  if (st.data.state === "connected_other") return "denied";
  if (st.data.state === "not_connected") return "not_connected";
  return syncRecent(deps, client, { force: true });
}

/** 매일 정리(cron): 7일 지난 캐시·대기열 지우기 + 구독 번호가 비었으면 구독 다시 만들기 + 남은 대기열 처리. */
export async function purgeDaily(deps: StravaDeps): Promise<{ ok: boolean; activities?: number; events?: number; processed?: number; subscription?: string }> {
  const client = deps.getClient();
  if (!client) return { ok: false };
  const r = await rpc(client, STRAVA_RPC.purge, {});
  if (r.error || !isObj(r.data)) return { ok: false };
  const k = deps.getKeyring();
  let subscription: string | undefined;
  if (k.status === "ok") {
    const row = await readTokenRow(client);
    if (row && row !== "error" && !row.subscriptionId) {
      const keys = await deps.readAppKeys();
      subscription = keys ? await ensureSubscription(deps, client, keys, k.keyring) : "failed";
    }
  }
  const p = k.status === "ok" ? await processEvents(deps, client, 10) : { done: 0, failed: 0 };
  return { ok: true, activities: Number(r.data.activities), events: Number(r.data.events), processed: p.done, ...(subscription ? { subscription } : {}) };
}
