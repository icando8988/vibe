/**
 * BE-STRAVA-ADMIN 서버 흐름 시험. 가짜 fetch·가짜 DB만(실제 Strava 호출 0, 실제 기록 0).
 * 금지선 11(토큰 노출)·12(허용 칸)·13(갱신 경합)·10(위조 웹훅) 서버 쪽, 연결·끊기 순서.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseKeyring, type KeyringResult } from "@/server/distribution/connections/crypto";
import {
  accessToken,
  disconnect,
  finishConnect,
  handleWebhookGet,
  handleWebhookPost,
  loadAdminView,
  parseActivity,
  parseTokenResponse,
  purgeDaily,
  rateLimitPause,
  startConnect,
  STRAVA_RPC,
  syncRecent,
  verifyDeauth,
  type FetchLike,
  type StravaDeps,
} from "@/server/strava/core";
import { checkWebhookVerifyToken, decryptTokens, encryptTokens, signState, verifyState, webhookVerifyToken } from "@/server/strava/crypto";
import { readStateCookie, stravaAuthorizeResponse, stravaResultResponse } from "@/server/strava/http";

const FX = JSON.parse(readFileSync("tests/fixtures/strava/fake-responses.json", "utf8"));
const kr = parseKeyring(`v3:${randomBytes(32).toString("base64")},v2:${randomBytes(32).toString("base64")}`);
if (kr.status !== "ok") throw new Error("키링 준비 실패");
const KEYRING = kr.keyring;
const ADMIN = "00000000-0000-4000-8000-0000000057a1";
const OTHER = "00000000-0000-4000-8000-0000000057b1";
const ATH = "900000001";
const KEYS = { clientId: "123456", clientSecret: "fakeclientsecret0000000000000000000000ab" };
const SITE = "https://vibe.example.test";
const NOW = new Date("2026-12-09T03:00:00Z");

type Call = { fn: string; params: Record<string, unknown> };
type Res = { status: number; body?: unknown; headers?: Record<string, string> };

function fakeDb(over: Partial<Record<string, (p: Record<string, unknown>) => unknown>> = {}) {
  const calls: Call[] = [];
  let ticketNo = 100;
  const conn = {
    row: null as null | Record<string, unknown>,
  };
  const handlers: Record<string, (p: Record<string, unknown>) => unknown> = {
    [STRAVA_RPC.status]: (p) => (conn.row ? (p.p_actor_id === conn.row.owner_user_id ? { ok: true, state: conn.row.state } : { ok: true, state: "connected_other", connected_at: "x" }) : { ok: true, state: "not_connected" }),
    [STRAVA_RPC.overview]: () => ({ ok: true, state: "connected", summary: {}, items: [] }),
    [STRAVA_RPC.save]: (p) => {
      if (conn.row && conn.row.owner_user_id !== p.p_actor_id) return { ok: false, code: "CONFLICT" };
      conn.row = { owner_user_id: p.p_actor_id, athlete_id: p.p_athlete_id, state: p.p_state, key_version: p.p_key_version, aad_version: p.p_aad_version, ciphertext: p.p_ciphertext, nonce: p.p_nonce, auth_tag: p.p_auth_tag, expires_at: p.p_expires_at, version: 1, subscription_id: null, rate_limited_until: null, last_sync_at: null };
      return { ok: true, version: 1 };
    },
    [STRAVA_RPC.readToken]: () => (conn.row ? [conn.row] : []),
    [STRAVA_RPC.rotate]: (p) => {
      if (!conn.row || conn.row.version !== p.p_expected_version) return { ok: false, code: "CONFLICT" };
      Object.assign(conn.row, { key_version: p.p_key_version, ciphertext: p.p_ciphertext, nonce: p.p_nonce, auth_tag: p.p_auth_tag, expires_at: p.p_expires_at, version: (conn.row.version as number) + 1, state: "connected" });
      return { ok: true, version: conn.row.version };
    },
    [STRAVA_RPC.markReauth]: () => {
      if (conn.row) conn.row.state = "needs_reauth";
      return true;
    },
    [STRAVA_RPC.note]: (p) => {
      if (conn.row && p.p_synced) conn.row.last_sync_at = NOW.toISOString();
      if (conn.row && p.p_subscription_id) conn.row.subscription_id = p.p_subscription_id;
      return true;
    },
    [STRAVA_RPC.put]: (p) => (p.p_sport_type ? "saved" : "removed"),
    [STRAVA_RPC.prune]: () => 0,
    [STRAVA_RPC.receive]: () => ({ result: "queued", id: 1 }),
    [STRAVA_RPC.claim]: () => [],
    [STRAVA_RPC.finish]: () => true,
    [STRAVA_RPC.deauthorize]: (p) => {
      if (conn.row && conn.row.athlete_id === p.p_athlete_id) {
        conn.row = null;
        return true;
      }
      return false;
    },
    [STRAVA_RPC.purge]: () => ({ ok: true, activities: 0, events: 0 }),
    [STRAVA_RPC.ticket]: () => ++ticketNo,
    [STRAVA_RPC.disconnect]: (p) => {
      if (conn.row && conn.row.owner_user_id !== p.p_actor_id) return { ok: false, code: "FORBIDDEN" };
      const had = conn.row !== null;
      conn.row = null;
      return { ok: true, removed: had };
    },
    ...over,
  };
  const client = {
    rpc: async (fn: string, params: Record<string, unknown>) => {
      calls.push({ fn, params });
      const h = handlers[fn];
      return h ? { data: h(params), error: null } : { data: null, error: { message: "unknown fn" } };
    },
  };
  return { client, calls, conn };
}

function fakeFetch(routes: Array<[RegExp, string, Res | ((body: string) => Res)]>) {
  const calls: Array<{ url: string; method: string; body: string; headers: Record<string, string> }> = [];
  const f: FetchLike = async (url, init) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ?? "", headers: init?.headers ?? {} });
    const hit = routes.find(([re, m]) => re.test(url) && m === method);
    const r = hit ? (typeof hit[2] === "function" ? hit[2](init?.body ?? "") : hit[2]) : { status: 404 };
    return { status: r.status, ok: r.status >= 200 && r.status < 300, headers: { get: (n: string) => r.headers?.[n.toLowerCase()] ?? null }, json: async () => r.body };
  };
  return { f, calls };
}

function deps(over: Partial<StravaDeps> & { db?: ReturnType<typeof fakeDb>; http?: ReturnType<typeof fakeFetch>; actor?: string | null; keyring?: KeyringResult } = {}): StravaDeps {
  const db = over.db ?? fakeDb();
  const http = over.http ?? fakeFetch([]);
  const actor = over.actor === undefined ? ADMIN : over.actor;
  return {
    resolveActor: async () => (actor ? { ok: true, actorId: actor } : { ok: false, reason: "unauthenticated" as never }),
    getClient: () => db.client,
    getKeyring: () => over.keyring ?? kr,
    readAppKeys: async () => KEYS,
    fetch: http.f,
    siteOrigin: SITE,
    now: () => NOW,
    ...over,
  };
}

/** 연결된 상태의 가짜 DB(토큰 봉투는 진짜 암호화) */
function connectedDb(expiresAt: Date, over: Parameters<typeof fakeDb>[0] = {}) {
  const db = fakeDb(over);
  const env = encryptTokens(KEYRING, { athleteId: ATH, ownerUserId: ADMIN }, { access: "fake-access-token-0001", refresh: "fake-refresh-token-0001" });
  db.conn.row = { owner_user_id: ADMIN, athlete_id: ATH, state: "connected", key_version: env.keyVersion, aad_version: 1, ciphertext: env.ciphertext, nonce: env.nonce, auth_tag: env.tag, expires_at: expiresAt.toISOString(), version: 1, subscription_id: "777", rate_limited_until: null, last_sync_at: null };
  return db;
}
const allText = (x: unknown) => JSON.stringify(x);

describe("암호 도우미", () => {
  it("토큰 봉투는 같은 선수·관리자로만 풀리고, 다른 줄로 옮기면 null, 키 회전 뒤 옛 판도 풀림", () => {
    const env = encryptTokens(KEYRING, { athleteId: ATH, ownerUserId: ADMIN }, { access: "fake-access-token-0001", refresh: "fake-refresh-token-0001" });
    expect(allText(env)).not.toContain("fake-access");
    expect(decryptTokens(KEYRING, { athleteId: ATH, ownerUserId: ADMIN }, env)).toEqual({ access: "fake-access-token-0001", refresh: "fake-refresh-token-0001" });
    expect(decryptTokens(KEYRING, { athleteId: "900000002", ownerUserId: ADMIN }, env)).toBeNull();
    expect(decryptTokens(KEYRING, { athleteId: ATH, ownerUserId: OTHER }, env)).toBeNull();
    expect(decryptTokens(KEYRING, { athleteId: ATH, ownerUserId: ADMIN }, { ...env, tag: Buffer.alloc(16).toString("base64") })).toBeNull();
  });
  it("state: 같은 관리자·10분 안·같은 nonce만 통과", () => {
    const { state, cookieValue } = signState(KEYRING, ADMIN, NOW);
    expect(verifyState(KEYRING, cookieValue, state, ADMIN, NOW)).toBe(true);
    expect(verifyState(KEYRING, cookieValue, state, OTHER, NOW)).toBe(false);
    expect(verifyState(KEYRING, cookieValue, state, ADMIN, new Date(NOW.getTime() + 601_000))).toBe(false);
    expect(verifyState(KEYRING, cookieValue, signState(KEYRING, ADMIN, NOW).state, ADMIN, NOW)).toBe(false);
    expect(verifyState(KEYRING, cookieValue.replace(/.$/, (c) => (c === "A" ? "B" : "A")), state, ADMIN, NOW)).toBe(false);
    expect(verifyState(KEYRING, null, state, ADMIN, NOW)).toBe(false);
  });
  it("웹훅 확인 문자열은 키링에서 만들고 32자, 틀리면 false", () => {
    const t = webhookVerifyToken(KEYRING);
    expect(t).toHaveLength(32);
    expect(checkWebhookVerifyToken(KEYRING, t)).toBe(true);
    expect(checkWebhookVerifyToken(KEYRING, t.replace(/^./, (c) => (c === "a" ? "b" : "a")))).toBe(false);
    expect(checkWebhookVerifyToken(KEYRING, null)).toBe(false);
  });
});

describe("12 받은 값은 허용 칸만", () => {
  it("활동에서 이름·설명·지도·좌표·심박은 버리고 10개 칸만, 날짜는 현지 날짜", () => {
    const a = parseActivity(FX.activities[0]);
    expect(a).toEqual({ activityId: "990000000001", athleteId: ATH, sportType: "Ride", startDateLocal: "2026-12-09", startAt: "2026-12-08T22:10:00.000Z", distanceM: 27413, movingTimeS: 4702, elevationGainM: 312, isPrivate: false, visibility: null });
    const t = allText(a);
    for (const bad of ["가짜 아침", "polyline", "37.5", "heartrate", "141"]) expect(t).not.toContain(bad);
    expect(parseActivity({ ...FX.activities[0], id: "abc" })).toBeNull();
    expect(parseActivity({ ...FX.activities[0], distance: -1 })).toBeNull();
  });
  it("HOME-STRAVA visibility는 Strava 세 값만 그대로, 없거나 모르는 값·글자 아님은 null(공개 안 됨), private=false만으로 공개값을 만들지 않음", () => {
    for (const v of ["everyone", "followers_only", "only_me"]) expect(parseActivity({ ...FX.activities[0], visibility: v })?.visibility).toBe(v);
    for (const v of [undefined, null, "", "Everyone", "public", true, 1]) expect(parseActivity({ ...FX.activities[0], visibility: v })?.visibility, String(v)).toBeNull();
    expect(parseActivity({ ...FX.activities[0], private: false })?.visibility).toBeNull();
  });
  it("토큰 응답에서 선수 칸은 번호만", () => {
    const p = parseTokenResponse(FX.token)!;
    expect(p.athleteId).toBe(ATH);
    expect(allText(p)).not.toMatch(/가짜|firstname|profile|city/);
    expect(parseTokenResponse({ ...FX.token, access_token: "x" })).toBeNull();
  });
  it("호출 한도: 429는 다음 15분 경계, 일 한도 다 쓰면 UTC 자정, 80% 넘으면 15분 경계", () => {
    const h = (o: Record<string, string>) => ({ get: (n: string) => o[n.toLowerCase()] ?? null });
    expect(rateLimitPause(429, h({}), NOW)?.toISOString()).toBe("2026-12-09T03:15:00.000Z");
    expect(rateLimitPause(200, h({ "x-readratelimit-usage": "10,1000", "x-readratelimit-limit": "100,1000" }), NOW)?.toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(rateLimitPause(200, h({ "x-readratelimit-usage": "80,100", "x-readratelimit-limit": "100,1000" }), NOW)?.toISOString()).toBe("2026-12-09T03:15:00.000Z");
    expect(rateLimitPause(200, h({ "x-readratelimit-usage": "3,30", "x-readratelimit-limit": "100,1000" }), NOW)).toBeNull();
  });
});

describe("연결", () => {
  it("시작: 승인 관리자·키·사이트 주소가 있을 때만, 허락 범위 activity:read_all, 콜백 주소 고정, state 쿠키", async () => {
    const out = await startConnect(deps());
    if (out.kind !== "redirect") throw new Error(out.result);
    const u = new URL(out.url);
    expect(u.origin + u.pathname).toBe("https://www.strava.com/oauth/authorize");
    expect(u.searchParams.get("scope")).toBe("activity:read_all");
    expect(u.searchParams.get("redirect_uri")).toBe(`${SITE}/api/admin/strava/callback`);
    expect(u.searchParams.get("client_secret")).toBeNull();
    const res = stravaAuthorizeResponse(out.url, out.cookieValue);
    expect(res.status).toBe(303);
    expect(res.headers.get("set-cookie")).toMatch(/^__Host-strava-oauth=.+; Path=\/; Max-Age=600; HttpOnly; Secure; SameSite=Lax$/);
    expect(await startConnect(deps({ actor: null }))).toEqual({ kind: "result", result: "denied" });
    expect(await startConnect(deps({ readAppKeys: async () => null }))).toEqual({ kind: "result", result: "keys_missing" });
    expect(await startConnect(deps({ siteOrigin: null }))).toEqual({ kind: "result", result: "not_ready" });
    const other = connectedDb(new Date(NOW.getTime() + 3600e3));
    expect(await startConnect(deps({ db: other, actor: OTHER }))).toEqual({ kind: "result", result: "connected_other" });
    expect(stravaAuthorizeResponse("https://evil.example/", "x").headers.get("location")).toBe("/admin/training?strava=unexpected");
  });
  it("콜백: state 틀림·취소·읽기 범위 없음은 토큰 교환 없이 끝, 성공하면 봉투만 저장하고 구독 확인", async () => {
    const db = fakeDb();
    const http = fakeFetch([
      [/oauth\/token$/, "POST", { status: 200, body: FX.token }],
      [/push_subscriptions\?/, "GET", { status: 200, body: [] }],
      [/push_subscriptions$/, "POST", { status: 201, body: { id: 777 } }],
    ]);
    const d = deps({ db, http });
    const { state, cookieValue } = signState(KEYRING, ADMIN, NOW);
    expect(await finishConnect(d, { code: "abcdefghij12", state: "x".repeat(43), scope: "read,activity:read_all", error: null, cookie: cookieValue })).toBe("invalid_state");
    expect(await finishConnect(d, { code: null, state, scope: null, error: "access_denied", cookie: cookieValue })).toBe("cancelled");
    expect(await finishConnect(d, { code: "abcdefghij12", state, scope: "read", error: null, cookie: cookieValue })).toBe("scope_missing");
    expect(http.calls).toHaveLength(0);
    expect(await finishConnect(d, { code: "abcdefghij12", state, scope: "read,activity:read_all", error: null, cookie: cookieValue })).toBe("connected");
    const saved = db.calls.find((c) => c.fn === STRAVA_RPC.save)!;
    expect(saved.params).toMatchObject({ p_actor_id: ADMIN, p_athlete_id: ATH, p_scope: "activity:read_all", p_state: "connected" });
    expect(allText(db.calls)).not.toContain("fake-access-token");
    expect(allText(db.calls)).not.toContain("fake-refresh-token");
    expect(allText(db.calls)).not.toContain(KEYS.clientSecret);
    const sub = http.calls.find((c) => c.method === "POST" && /push_subscriptions$/.test(c.url))!;
    expect(new URLSearchParams(sub.body).get("callback_url")).toBe(`${SITE}/api/strava/webhook`);
    expect(checkWebhookVerifyToken(KEYRING, new URLSearchParams(sub.body).get("verify_token"))).toBe(true);
    expect(db.conn.row!.subscription_id).toBe("777");
    // 모든 바깥 호출은 strava.com으로만
    for (const c of http.calls) expect(new URL(c.url).hostname).toBe("www.strava.com");
  });
  it("콜백: 읽기 범위만 받으면 limited_scope, 다른 관리자가 이미 연결했으면 conflict이고 받은 토큰을 바로 철회", async () => {
    const http = fakeFetch([
      [/oauth\/token$/, "POST", { status: 200, body: FX.token }],
      [/push_subscriptions\?/, "GET", { status: 200, body: [{ id: 777, callback_url: `${SITE}/api/strava/webhook` }] }],
      [/oauth\/revoke$/, "POST", { status: 200, body: {} }],
    ]);
    const s1 = signState(KEYRING, ADMIN, NOW);
    expect(await finishConnect(deps({ http }), { code: "abcdefghij12", state: s1.state, scope: "read,activity:read", error: null, cookie: s1.cookieValue })).toBe("limited_scope");
    const taken = connectedDb(new Date(NOW.getTime() + 3600e3));
    const s2 = signState(KEYRING, OTHER, NOW);
    expect(await finishConnect(deps({ http, db: taken, actor: OTHER }), { code: "abcdefghij12", state: s2.state, scope: "activity:read_all", error: null, cookie: s2.cookieValue })).toBe("conflict");
    const revoke = http.calls.filter((c) => /oauth\/revoke$/.test(c.url));
    expect(revoke).toHaveLength(1);
    expect(revoke[0]!.headers.authorization).toMatch(/^Basic /);
  });
  it("결과 이동은 허용 목록 코드만, state 쿠키 읽기", () => {
    expect(stravaResultResponse("connected").headers.get("location")).toBe("/admin/training?strava=connected");
    expect(stravaResultResponse("<script>").headers.get("location")).toBe("/admin/training?strava=unexpected");
    expect(stravaResultResponse("connected", { clearCookie: true }).headers.get("set-cookie")).toContain("Max-Age=0");
    expect(readStateCookie("a=1; __Host-strava-oauth=v.n.e.a.m; b=2")).toBe("v.n.e.a.m");
    expect(readStateCookie("a=1")).toBeNull();
  });
});

describe("13 토큰 갱신", () => {
  it("만료 10분 안이면 갱신하고 새 refresh token까지 봉투로 저장(평문은 DB 호출에 없음)", async () => {
    const db = connectedDb(new Date(NOW.getTime() + 5 * 60e3));
    const http = fakeFetch([[/oauth\/token$/, "POST", { status: 200, body: FX.refreshed }]]);
    const t = await accessToken(deps({ db, http }), db.client);
    expect(t?.token).toBe("fake-access-token-0002");
    expect(new URLSearchParams(http.calls[0]!.body).get("refresh_token")).toBe("fake-refresh-token-0001");
    const env = { keyVersion: db.conn.row!.key_version as number, aadVersion: 1 as const, ciphertext: String(db.conn.row!.ciphertext), nonce: String(db.conn.row!.nonce), tag: String(db.conn.row!.auth_tag) };
    expect(decryptTokens(KEYRING, { athleteId: ATH, ownerUserId: ADMIN }, env)).toEqual({ access: "fake-access-token-0002", refresh: "fake-refresh-token-0002" });
    expect(allText(db.calls)).not.toContain("fake-refresh-token-0002");
  });
  it("Strava가 갱신을 거절(400·401)하면 다시 연결 필요로 표시하고 null", async () => {
    const db = connectedDb(new Date(NOW.getTime() + 60e3));
    const http = fakeFetch([[/oauth\/token$/, "POST", { status: 401, body: {} }]]);
    expect(await accessToken(deps({ db, http }), db.client)).toBeNull();
    expect(db.conn.row!.state).toBe("needs_reauth");
  });
  it("저장 때 version이 바뀌었으면(다른 처리가 먼저 갱신) 다시 읽어 그 토큰을 씀", async () => {
    const db = connectedDb(new Date(NOW.getTime() + 60e3));
    let first = true;
    const rotate = db.client.rpc;
    db.client.rpc = async (fn, params) => {
      if (fn === STRAVA_RPC.rotate && first) {
        first = false;
        // 다른 처리가 먼저 갱신해 둔 상태를 흉내
        const env = encryptTokens(KEYRING, { athleteId: ATH, ownerUserId: ADMIN }, { access: "fake-access-token-0009", refresh: "fake-refresh-token-0009" });
        Object.assign(db.conn.row!, { ciphertext: env.ciphertext, nonce: env.nonce, auth_tag: env.tag, key_version: env.keyVersion, expires_at: new Date(NOW.getTime() + 6 * 3600e3).toISOString(), version: 2 });
        return { data: { ok: false, code: "CONFLICT" }, error: null };
      }
      return rotate(fn, params);
    };
    const http = fakeFetch([[/oauth\/token$/, "POST", { status: 200, body: FX.refreshed }]]);
    expect((await accessToken(deps({ db, http }), db.client))?.token).toBe("fake-access-token-0009");
  });
});

describe("받기", () => {
  it("최근 7일 목록 한 번: 자전거만 넣고(달리기 제외), 허용 칸만 DB로, 창 안 지우기 보정, 받은 시각 기록", async () => {
    const db = connectedDb(new Date(NOW.getTime() + 3600e3));
    const http = fakeFetch([[/athlete\/activities/, "GET", { status: 200, body: FX.activities, headers: { "x-readratelimit-usage": "1,1", "x-readratelimit-limit": "100,1000" } }]]);
    expect(await syncRecent(deps({ db, http }), db.client, { force: false })).toBe("synced");
    expect(http.calls).toHaveLength(1);
    const u = new URL(http.calls[0]!.url);
    expect(u.searchParams.get("after")).toBe(String(Math.floor(NOW.getTime() / 1000) - 7 * 86400));
    expect(http.calls[0]!.headers.authorization).toBe("Bearer fake-access-token-0001");
    const puts = db.calls.filter((c) => c.fn === STRAVA_RPC.put);
    expect(puts.map((p) => p.params.p_activity_id)).toEqual(["990000000001", "990000000003"]);
    expect(Object.keys(puts[0]!.params).sort()).toEqual(["p_activity_id", "p_athlete_id", "p_distance_m", "p_elevation_gain_m", "p_fetch_ticket", "p_is_private", "p_moving_time_s", "p_sport_type", "p_start_at", "p_start_date_local", "p_visibility"]);
    // HOME-STRAVA R2: 목록 한 번에 번호 한 개, 그 목록에서 넣는 줄은 모두 같은 번호
    expect(db.calls.filter((c) => c.fn === STRAVA_RPC.ticket)).toHaveLength(1);
    expect(puts.map((p) => p.params.p_fetch_ticket)).toEqual([101, 101]);
    expect(allText(puts)).not.toMatch(/가짜|polyline|heartrate/);
    expect(db.calls.find((c) => c.fn === STRAVA_RPC.prune)!.params.p_keep).toEqual(["990000000001", "990000000002", "990000000003"]);
    // 1시간 안이면 다시 부르지 않음
    expect(await syncRecent(deps({ db, http }), db.client, { force: false })).toBe("skipped_recent");
    expect(http.calls).toHaveLength(1);
  });
  it("실패 이유 기록(주인님 12-10 허락): 단계 이름과 응답 번호만 한 줄, 토큰·키·활동 내용은 없음", async () => {
    const run = async (http: ReturnType<typeof fakeFetch>, over: Partial<StravaDeps> = {}, expires = new Date(NOW.getTime() + 3600e3)) => {
      const db = connectedDb(expires);
      const lines: string[] = [];
      const r = await syncRecent(deps({ db, http, log: (l) => lines.push(l), ...over }), db.client, { force: true });
      return { r, lines };
    };
    const forbidden = /fake-access|fake-refresh|secret|polyline|990000/;
    for (const status of [403, 402, 500]) {
      const { r, lines } = await run(fakeFetch([[/athlete\/activities/, "GET", { status }]]));
      expect(r).toBe("failed");
      expect(lines).toEqual([`[strava] sync_failed stage=list_status status=${status}`]);
    }
    const unreachable: FetchLike = async () => {
      throw new Error("timeout fake-access-token-0001");
    };
    const u = await run({ f: unreachable, calls: [] });
    expect(u).toEqual({ r: "failed", lines: ["[strava] sync_failed stage=list_unreachable"] });
    const body = await run(fakeFetch([[/athlete\/activities/, "GET", { status: 200, body: { message: "x" } }]]));
    expect(body.lines).toEqual(["[strava] sync_failed stage=list_body status=200"]);
    const noKeys = await run(fakeFetch([]), { readAppKeys: async () => null }, new Date(NOW.getTime() + 60e3));
    expect(noKeys.lines).toEqual(["[strava] sync_failed stage=app_keys"]);
    const refresh = await run(fakeFetch([[/oauth\/token$/, "POST", { status: 503 }]]), {}, new Date(NOW.getTime() + 60e3));
    expect(refresh.lines).toEqual(["[strava] sync_failed stage=refresh_status status=503"]);
    const badKeyring = await run(fakeFetch([]), { getKeyring: () => ({ status: "missing" }) as never });
    expect(badKeyring.lines).toEqual(["[strava] sync_failed stage=keyring"]);
    for (const x of [u, body, noKeys, refresh, badKeyring]) expect(x.lines.join("\n")).not.toMatch(forbidden);
    // 검수 보완 1: 첫 토큰 행 읽기 DB 오류도 token_row(예외 메시지 없음)
    const dbErr = fakeDb({ [STRAVA_RPC.readToken]: () => {
      throw new Error("db down fake-refresh-token-0001");
    } });
    const errLines: string[] = [];
    expect(await syncRecent(deps({ db: dbErr, http: fakeFetch([]), log: (l) => errLines.push(l) }), dbErr.client, { force: true })).toBe("failed");
    expect(errLines).toEqual(["[strava] sync_failed stage=token_row"]);
    // 검수 보완 2: 200인데 JSON 해석 실패는 list_body status=200(응답 없음과 구분), 결과는 failed 그대로
    const badJsonFetch: FetchLike = async () => ({ status: 200, ok: true, headers: { get: () => null }, json: async () => {
      throw new SyntaxError("Unexpected token fake-access-token-0001");
    } });
    const badJson = await run({ f: badJsonFetch, calls: [] });
    expect(badJson).toEqual({ r: "failed", lines: ["[strava] sync_failed stage=list_body status=200"] });
    for (const x of [errLines, badJson.lines]) expect(x.join("\n")).not.toMatch(forbidden);
    // 403 본문의 고정 오류 이름만 덧붙임(message 등 다른 글은 버림)
    const inactive = await run(fakeFetch([[/athlete\/activities/, "GET", { status: 403, body: { message: "Forbidden fake-access-token-0001", errors: [{ resource: "Application", field: "Status", code: "Inactive" }] } }]]));
    expect(inactive).toEqual({ r: "failed", lines: ["[strava] sync_failed stage=list_status status=403 errors=Application/Status/Inactive"] });
    const scopeErr = await run(fakeFetch([[/athlete\/activities/, "GET", { status: 403, body: { message: "Authorization Error", errors: [{ resource: "AccessToken", field: "activity:read_permission", code: "missing" }, { resource: "x y fake-refresh", field: 1, code: "a".repeat(41) }, { resource: "A", field: "B", code: "C" }, { resource: "D", field: "E", code: "F" }] } }]]));
    expect(scopeErr.lines).toEqual(["[strava] sync_failed stage=list_status status=403 errors=AccessToken/activity:read_permission/missing,A/B/C"]);
    for (const x of [inactive, scopeErr]) expect(x.lines.join("\n")).not.toMatch(forbidden);
    // 성공이면 아무것도 남기지 않음, log가 없거나 던져도 결과는 같음
    const ok = await run(fakeFetch([[/athlete\/activities/, "GET", { status: 200, body: FX.activities }]]));
    expect(ok).toEqual({ r: "synced", lines: [] });
    const db2 = connectedDb(new Date(NOW.getTime() + 3600e3));
    const throwing = deps({ db: db2, http: fakeFetch([[/athlete\/activities/, "GET", { status: 403 }]]), log: () => { throw new Error("x"); } });
    expect(await syncRecent(throwing, db2.client, { force: true })).toBe("failed");
  });
  it("한도 멈춤 시각 전이면 부르지 않음, 429면 멈춤 시각 기록", async () => {
    const db = connectedDb(new Date(NOW.getTime() + 3600e3));
    db.conn.row!.rate_limited_until = new Date(NOW.getTime() + 60e3).toISOString();
    const http = fakeFetch([[/athlete\/activities/, "GET", { status: 429 }]]);
    expect(await syncRecent(deps({ db, http }), db.client, { force: true })).toBe("rate_limited");
    expect(http.calls).toHaveLength(0);
    db.conn.row!.rate_limited_until = null;
    expect(await syncRecent(deps({ db, http }), db.client, { force: true })).toBe("rate_limited");
    expect(db.calls.find((c) => c.fn === STRAVA_RPC.note && c.params.p_rate_limited_until)!.params.p_rate_limited_until).toBe("2026-12-09T03:15:00.000Z");
  });
  it("대기열: 상세 한 번씩, 없어진 활동(404)은 지움", async () => {
    const db = connectedDb(new Date(NOW.getTime() + 3600e3), { [STRAVA_RPC.claim]: () => [{ id: 1, object_id: 990000000004, aspect_type: "create" }, { id: 2, object_id: 990000000005, aspect_type: "update" }] });
    db.conn.row!.last_sync_at = NOW.toISOString();
    const http = fakeFetch([
      [/activities\/990000000004$/, "GET", { status: 200, body: FX.detail }],
      [/activities\/990000000005$/, "GET", { status: 404 }],
    ]);
    const { processEvents } = await import("@/server/strava/core");
    expect(await processEvents(deps({ db, http }), db.client, 5)).toEqual({ done: 2, failed: 0 });
    const puts = db.calls.filter((c) => c.fn === STRAVA_RPC.put);
    expect(puts[0]!.params).toMatchObject({ p_activity_id: "990000000004", p_sport_type: "GravelRide", p_start_date_local: "2026-12-09" });
    expect(puts[1]!.params).toMatchObject({ p_activity_id: "990000000005", p_sport_type: null });
    expect(db.calls.filter((c) => c.fn === STRAVA_RPC.finish).map((c) => c.params.p_ok)).toEqual([true, true]);
  });
  it("HOME-STRAVA R2 수집 표: Strava에 묻기 전에 번호를 받고(목록 한 번·상세마다 새 번호), 받지 못하면 null로 넘김(공개 근거 없음)", async () => {
    const http = fakeFetch([
      [/athlete\/activities/, "GET", { status: 200, body: FX.activities }],
      [/activities\/990000000004$/, "GET", { status: 200, body: FX.detail }],
      [/activities\/990000000005$/, "GET", { status: 200, body: FX.detail }],
    ]);
    // 번호를 내줄 때 이미 나간 Strava 요청 수를 적어 둔다(번호가 요청보다 먼저인지)
    const seenAt: number[] = [];
    let n = 500;
    const db = connectedDb(new Date(NOW.getTime() + 3600e3), {
      [STRAVA_RPC.ticket]: () => {
        seenAt.push(http.calls.length);
        return ++n;
      },
      [STRAVA_RPC.claim]: () => [{ id: 1, object_id: 990000000004, aspect_type: "create" }, { id: 2, object_id: 990000000005, aspect_type: "update" }],
    });
    expect(await syncRecent(deps({ db, http }), db.client, { force: true })).toBe("synced");
    expect(seenAt).toEqual([0, 1, 2]);
    const puts = db.calls.filter((c) => c.fn === STRAVA_RPC.put).map((c) => [c.params.p_activity_id, c.params.p_fetch_ticket]);
    expect(puts).toEqual([["990000000001", 501], ["990000000003", 501], ["990000000004", 502], ["990000000004", 503]]);

    // R3: 번호마다 그 뒤, 다음 Strava 요청 전에 토큰을 다시 읽음(토큰 읽은 뒤 재연결되면 번호가 새 연결 하한 이하)
    const order: string[] = [];
    const h3 = fakeFetch([
      [/athlete\/activities/, "GET", { status: 200, body: FX.activities }],
      [/activities\/990000000004$/, "GET", { status: 200, body: FX.detail }],
      [/activities\/990000000005$/, "GET", { status: 200, body: FX.detail }],
    ]);
    let m = 700;
    const d3 = connectedDb(new Date(NOW.getTime() + 3600e3), {
      [STRAVA_RPC.ticket]: () => {
        order.push(`T${h3.calls.length}`);
        return ++m;
      },
      [STRAVA_RPC.claim]: () => [{ id: 1, object_id: 990000000004, aspect_type: "create" }, { id: 2, object_id: 990000000005, aspect_type: "update" }],
    });
    const readTok = d3.client.rpc;
    d3.client.rpc = async (fn: string, params: Record<string, unknown>) => {
      if (fn === STRAVA_RPC.readToken) order.push(`R${h3.calls.length}`);
      return readTok(fn, params);
    };
    expect(await syncRecent(deps({ db: d3, http: h3 }), d3.client, { force: true })).toBe("synced");
    // 각 번호(T n) 바로 뒤에 같은 요청 수에서 토큰 읽기(R n)가 와야 함
    order.forEach((x, i) => {
      if (x.startsWith("T")) expect(order[i + 1], order.join(" ")).toBe(`R${x.slice(1)}`);
    });
    expect(order.filter((x) => x.startsWith("T"))).toEqual(["T0", "T1", "T2"]);

    // 번호 함수가 실패하거나 이상한 값을 주면 null
    for (const bad of [() => { throw new Error("x"); }, () => 0, () => -1, () => "abc", () => 1.5, () => null]) {
      const h = fakeFetch([[/athlete\/activities/, "GET", { status: 200, body: FX.activities }]]);
      const d2 = connectedDb(new Date(NOW.getTime() + 3600e3), { [STRAVA_RPC.ticket]: bad });
      expect(await syncRecent(deps({ db: d2, http: h }), d2.client, { force: true })).toBe("synced");
      const ps = d2.calls.filter((c) => c.fn === STRAVA_RPC.put);
      expect(ps.length).toBeGreaterThan(0);
      for (const p of ps) expect(p.params.p_fetch_ticket, String(bad)).toBeNull();
    }
  });
});

describe("10 웹훅", () => {
  it("구독 확인: 확인 문자열이 맞을 때만 challenge를 그대로 돌려줌", () => {
    const ok = new URLSearchParams({ "hub.mode": "subscribe", "hub.challenge": "fake-challenge", "hub.verify_token": webhookVerifyToken(KEYRING) });
    expect(handleWebhookGet(deps(), ok)).toEqual({ status: 200, body: { "hub.challenge": "fake-challenge" } });
    const bad = new URLSearchParams({ "hub.mode": "subscribe", "hub.challenge": "x", "hub.verify_token": "y".repeat(32) });
    expect(handleWebhookGet(deps(), bad).status).toBe(403);
    expect(handleWebhookGet(deps({ keyring: { status: "not_configured" } }), ok).status).toBe(403);
  });
  it("이벤트: 4KB 넘으면 413, 모양 틀리면 400, 철회(authorized=false)는 그대로 DB로, 생김은 queued", async () => {
    const db = fakeDb();
    const d = deps({ db });
    expect((await handleWebhookPost(d, "x".repeat(5000))).status).toBe(413);
    expect((await handleWebhookPost(d, "{bad")).status).toBe(400);
    expect((await handleWebhookPost(d, JSON.stringify({ object_type: "activity" }))).status).toBe(400);
    const ev = { object_type: "athlete", object_id: 900000001, aspect_type: "update", owner_id: 900000001, subscription_id: 777, event_time: 1765000000, updates: { authorized: "false" } };
    expect((await handleWebhookPost(d, JSON.stringify(ev))).status).toBe(200);
    expect(db.calls.at(-1)!.params).toMatchObject({ p_object_type: "athlete", p_owner_id: "900000001", p_subscription_id: "777", p_authorized_false: true });
    const r = await handleWebhookPost(d, JSON.stringify({ ...ev, object_type: "activity", object_id: 990000000001, aspect_type: "create", updates: { title: "가짜 제목" } }));
    expect(r).toMatchObject({ status: 200, queued: true });
    expect(allText(db.calls)).not.toContain("가짜 제목");
  });
  it("알림 보강: 칸 하나만 틀려도 400이고 DB 호출 0, DB 오류는 500 retry, DB 없음은 200, 이상한 선수 번호면 확인 안 넘김", async () => {
    const ev = { object_type: "activity", object_id: 990000000001, aspect_type: "create", owner_id: 900000001, subscription_id: 777, event_time: 1765000000 };
    const db = fakeDb();
    const d = deps({ db });
    const bad: [string, Record<string, unknown>][] = [
      ["종류 비움", { aspect_type: null }],
      ["종류 숫자", { aspect_type: 1 }],
      ["대상 비움", { object_type: undefined }],
      ["시각 0", { event_time: 0 }],
      ["시각 음수", { event_time: -1 }],
      ["시각 소수", { event_time: 1765000000.5 }],
      ["시각 글자", { event_time: "1765000000" }],
      ["시각 너무 큼", { event_time: 2 ** 53 }],
      ["번호 비움", { object_id: null }],
      ["선수 비움", { owner_id: undefined }],
      ["구독 비움", { subscription_id: null }],
    ];
    for (const [name, patch] of bad) {
      const r = await handleWebhookPost(d, JSON.stringify({ ...ev, ...patch }));
      expect(r.status, name).toBe(400);
    }
    expect((await handleWebhookPost(d, "[]")).status).toBe(400);
    expect((await handleWebhookPost(d, "null")).status).toBe(400);
    expect(db.calls).toHaveLength(0);
    // DB 오류(함수 없음 등) → 500 retry(Strava가 다시 보냄), 응답 뒤 작업 없음
    const broken = fakeDb({ [STRAVA_RPC.receive]: undefined });
    const r500 = await handleWebhookPost(deps({ db: broken }), JSON.stringify(ev));
    expect(r500).toEqual({ status: 500, body: { error: "retry" } });
    // DB 연결 자체가 없으면(설정 전) 200으로 받고 아무것도 안 함
    const none = await handleWebhookPost({ ...deps({ db }), getClient: () => null }, JSON.stringify(ev));
    expect(none).toEqual({ status: 200, body: { ok: true } });
    // DB가 확인 필요를 돌려줘도 선수 번호 모양이 틀리면 확인을 넘기지 않음
    for (const athlete_id of [null, "", "abc", "-1"]) {
      const odd = fakeDb({ [STRAVA_RPC.receive]: () => ({ result: "verify_deauth", athlete_id }) });
      const r = await handleWebhookPost(deps({ db: odd }), JSON.stringify(ev));
      expect(r, String(athlete_id)).toEqual({ status: 200, body: { ok: true } });
    }
  });
});

describe("9 연결 끊기, 2 다른 관리자", () => {
  it("로컬 지우기(DB)가 원격 철회보다 먼저, 원격이 실패해도 로컬은 지워짐", async () => {
    const db = connectedDb(new Date(NOW.getTime() + 3600e3));
    const order: string[] = [];
    const rpc = db.client.rpc;
    db.client.rpc = async (fn, p) => {
      if (fn === STRAVA_RPC.disconnect) order.push("db");
      return rpc(fn, p);
    };
    const http = fakeFetch([
      [/oauth\/revoke$/, "POST", () => (order.push("revoke"), { status: 500 })],
      [/oauth\/deauthorize$/, "POST", () => (order.push("deauthorize"), { status: 500 })],
    ]);
    expect(await disconnect(deps({ db, http }), "정리")).toEqual({ status: "ok", removed: true, remote: "failed" });
    expect(order).toEqual(["db", "revoke", "deauthorize"]);
    expect(db.conn.row).toBeNull();
    expect(await disconnect(deps({ db, http }), "  ")).toEqual({ status: "invalid" });
  });
  it("R2 끊기는 연결한 본인만: 다른 관리자는 denied, 로컬 그대로, Strava 철회 호출 0", async () => {
    const db = connectedDb(new Date(NOW.getTime() + 3600e3));
    const http = fakeFetch([[/oauth\/(revoke|deauthorize)$/, "POST", { status: 200, body: {} }]]);
    expect(await disconnect(deps({ db, http, actor: OTHER }), "정리")).toEqual({ status: "denied" });
    expect(db.conn.row).not.toBeNull();
    expect(http.calls).toHaveLength(0);
  });
  it("다른 관리자 화면은 상태만(값 읽기·받기 호출 0)", async () => {
    const db = connectedDb(new Date(NOW.getTime() + 3600e3));
    const http = fakeFetch([]);
    const v = await loadAdminView(deps({ db, http, actor: OTHER }));
    expect(v).toMatchObject({ status: "ok", overview: null, sync: null, connection: { state: "connected_other" } });
    expect(db.calls.map((c) => c.fn)).toEqual([STRAVA_RPC.status]);
    expect(http.calls).toHaveLength(0);
  });
});

describe("R2 위조 철회 막기", () => {
  it("웹훅이 '확인 필요'를 돌려주면 응답에 선수 번호만 실어 넘김(그 자리에서 안 지움)", async () => {
    const db = fakeDb({ [STRAVA_RPC.receive]: () => ({ result: "verify_deauth", athlete_id: "900000001" }) });
    const ev = { object_type: "athlete", object_id: 900000001, aspect_type: "update", owner_id: 900000001, subscription_id: 777, event_time: 1765000000, updates: { authorized: "false" } };
    expect(await handleWebhookPost(deps({ db }), JSON.stringify(ev))).toEqual({ status: 200, body: { ok: true }, verifyDeauth: "900000001" });
    expect(db.calls.map((c) => c.fn)).toEqual([STRAVA_RPC.receive]);
  });
  it("가짜 철회 재현: Strava가 토큰 갱신을 받아 주면(아직 허락 중) 지우지 않고 새 토큰 저장", async () => {
    const db = connectedDb(new Date(NOW.getTime() + 5 * 3600e3)); // 만료가 멀어도 강제로 한 번 갱신
    const http = fakeFetch([[/oauth\/token$/, "POST", { status: 200, body: FX.refreshed }]]);
    expect(await verifyDeauth(deps({ db, http }), ATH)).toBe("still_authorized");
    expect(http.calls).toHaveLength(1);
    expect(db.conn.row).not.toBeNull();
    expect(db.conn.row!.version).toBe(2);
    expect(db.calls.some((c) => c.fn === STRAVA_RPC.deauthorize)).toBe(false);
  });
  it("진짜 철회: Strava가 갱신을 거절(401)하면 그 자리에서 모두 지움", async () => {
    const db = connectedDb(new Date(NOW.getTime() + 5 * 3600e3));
    const http = fakeFetch([[/oauth\/token$/, "POST", { status: 401, body: {} }]]);
    expect(await verifyDeauth(deps({ db, http }), ATH)).toBe("deauthorized");
    expect(db.conn.row).toBeNull();
    expect(db.calls.find((c) => c.fn === STRAVA_RPC.deauthorize)!.params).toEqual({ p_athlete_id: ATH });
  });
  it("Strava에 닿지 못하면(5xx·끊김) 확인 못 함 → 지우지 않음, 다른 선수 번호면 Strava도 안 부름", async () => {
    for (const st of [500, 503]) {
      const db = connectedDb(new Date(NOW.getTime() + 5 * 3600e3));
      const http = fakeFetch([[/oauth\/token$/, "POST", { status: st }]]);
      expect(await verifyDeauth(deps({ db, http }), ATH)).toBe("unverified");
      expect(db.conn.row).not.toBeNull();
    }
    const down = connectedDb(new Date(NOW.getTime() + 5 * 3600e3));
    const failing: FetchLike = async () => { throw new Error("network"); };
    expect(await verifyDeauth(deps({ db: down, fetch: failing }), ATH)).toBe("unverified");
    expect(down.conn.row).not.toBeNull();
    const other = connectedDb(new Date(NOW.getTime() + 5 * 3600e3));
    const http = fakeFetch([]);
    expect(await verifyDeauth(deps({ db: other, http }), "900000002")).toBe("ignored");
    expect(http.calls).toHaveLength(0);
    expect(other.conn.row).not.toBeNull();
  });
  it("매일 정리: 구독 번호가 비었으면 구독을 다시 만들고 번호를 적음, 있으면 Strava 구독 호출 0", async () => {
    const db = connectedDb(new Date(NOW.getTime() + 3600e3));
    db.conn.row!.subscription_id = null;
    const http = fakeFetch([
      [/push_subscriptions\?/, "GET", { status: 200, body: [] }],
      [/push_subscriptions$/, "POST", { status: 201, body: { id: 778 } }],
    ]);
    expect(await purgeDaily(deps({ db, http }))).toMatchObject({ ok: true, subscription: "created" });
    expect(db.conn.row!.subscription_id).toBe("778");
    const again = fakeFetch([]);
    expect(await purgeDaily(deps({ db, http: again }))).not.toHaveProperty("subscription");
    expect(again.calls).toHaveLength(0);
  });
});
