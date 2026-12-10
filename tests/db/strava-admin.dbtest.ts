/**
 * BE-STRAVA-ADMIN-IMPL (20261209250000_strava_admin.sql) — 금지선 시험(DB 쪽). 모두 가짜 자료(선수 900000001, 활동 99000000000x, 봉투 형식만).
 * 1 직접 읽기 0 · 2 다른 관리자 숫자 0 · 3 공개 훈련 값 불변 · 7 7일 캐시 · 8 삭제 즉시 · 9 끊기·철회 즉시 · 10 위조 웹훅 · 11 감사 기록에 봉투 없음
 * 12 허용 칸만 · 13 갱신 경합 · 14 운영 준비물 왕복
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emptyDb, exec, freshDb, migrationFiles, run, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG_NAME = "20261209250000_strava_admin.sql";
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "strava-admin", n), "utf8");

const U = {
  A: "00000000-0000-4000-8000-0000000057a1", // 연결할 관리자
  B: "00000000-0000-4000-8000-0000000057b1", // 다른 승인 관리자
  M: "00000000-0000-4000-8000-0000000057c1", // 회원
} as const;
const ATH = "900000001";
const ENV = { kv: 1, av: 1, ct: "RkFLRUZBS0VGQUtFRkFLRQ==", nonce: "MTIzNDU2Nzg5MDEy", tag: "MTIzNDU2Nzg5MDEyMzQ1Ng==" };
const ENV2 = { ...ENV, ct: "U0VDT05EU0VDT05EU0VDT04=" };
const TABLES = ["private.strava_connection", "private.strava_activities", "private.strava_webhook_events"];

let db: Db;
type J = Record<string, unknown>;
async function svc(fn: string, params: unknown[]): Promise<unknown> {
  const ph = params.map((_, i) => `$${i + 1}`).join(", ");
  await db.exec("begin");
  try {
    await db.exec("set local role service_role");
    const r = await db.query(`select public.${fn}(${ph}) r`, params);
    await db.exec("commit");
    return r.rows[0]!.r;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const one = async (sql: string, params: unknown[] = []) => (await run(db, null, null, sql, params)).rows[0] ?? {};
const kstDate = async (offset: number) => String((await one(`select to_char((now() at time zone 'Asia/Seoul')::date - $1::int, 'YYYY-MM-DD') d`, [offset])).d);
const save = (actor: string, athlete = ATH, env = ENV, scope = "activity:read_all", state = "connected") =>
  svc("strava_service_save_connection", [actor, athlete, scope, state, env.kv, env.av, env.ct, env.nonce, env.tag, new Date(Date.now() + 6 * 3600e3).toISOString()]) as Promise<J>;
const put = (id: string, sport: string | null, date: string, meters: number, athlete = ATH) =>
  svc("strava_service_put_activity", [athlete, id, sport, date, `${date}T07:00:00+09:00`, meters, 3600, 120, false]) as Promise<string>;
const receive = (o: { type?: string; id?: string; aspect?: string; owner?: string; sub?: string; time?: number; deauth?: boolean }) =>
  svc("strava_service_receive_event", [o.type ?? "activity", o.id ?? "990000000001", o.aspect ?? "create", o.owner ?? ATH, o.sub ?? "777", o.time ?? 1765000000, o.deauth ?? false]) as Promise<J>;
const count = async (t: string) => Number((await one(`select count(*)::int n from ${t}`)).n);
async function claim(n: number): Promise<J[]> {
  await db.exec("begin");
  try {
    await db.exec("set local role service_role");
    const r = await db.query("select * from public.strava_service_claim_events($1)", [n]);
    await db.exec("commit");
    return r.rows as J[];
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const reset = async () => exec(db, "delete from private.strava_webhook_events; delete from private.strava_activities; delete from private.strava_connection;");

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${U.A}', now()), ('${U.B}', now()), ('${U.M}', now());
     update public.profiles set approval_status = 'approved' where id in ('${U.A}', '${U.B}');
     update public.profiles set approval_status = 'active' where id = '${U.M}';
     insert into public.role_assignments (user_id, role) values ('${U.A}', 'admin'), ('${U.B}', 'admin');`,
  );
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("1 직접 읽기 0, 권한", () => {
  it("Strava 표 셋은 anon·authenticated·service_role 모두 select·insert 권한 없음, 직접 읽으면 42501", async () => {
    for (const t of TABLES) {
      for (const role of ["anon", "authenticated", "service_role"]) {
        const r = await one(`select has_table_privilege('${role}', '${t}', 'select') s, has_table_privilege('${role}', '${t}', 'insert') i`);
        expect([r.s, r.i], `${role} ${t}`).toEqual([false, false]);
      }
      for (const role of ["anon", "authenticated", "service_role"] as const) {
        expect((await run(db, role, role === "authenticated" ? U.A : null, `select * from ${t}`)).code, `${role} ${t}`).toBe("42501");
      }
    }
  });
  it("함수 15개는 service_role만, 회원·anon은 실행 권한 없음, 승인 관리자가 아니면 거절", async () => {
    const fns = (await run(db, null, null, `select p.oid::regprocedure::text s from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'strava\\_%'`)).rows.map((r) => String(r.s));
    // HOME-STRAVA(20261211150000): 공개 스위치·공개 읽기·수집 표 세 개 더함. 공개 읽기만 anon 실행(strava-public.dbtest)
    expect(fns).toHaveLength(18);
    for (const f of fns.filter((x) => x !== "strava_public_snapshot()")) {
      for (const role of ["anon", "authenticated"]) expect((await one(`select has_function_privilege('${role}', '${f}', 'execute') x`)).x, `${role} ${f}`).toBe(false);
      expect((await one(`select has_function_privilege('service_role', '${f}', 'execute') x`)).x, f).toBe(true);
    }
    await expect(svc("strava_admin_status", [U.M])).rejects.toThrow();
    await expect(save(U.M)).rejects.toThrow();
  });
});

describe("2 다른 관리자에게 숫자 0", () => {
  it("A가 연결하면 B의 연결은 CONFLICT, B 상태는 connected_other와 시각만, B overview는 FORBIDDEN", async () => {
    await reset();
    expect(await save(U.A)).toMatchObject({ ok: true, version: 1 });
    expect(await save(U.B)).toMatchObject({ ok: false, code: "CONFLICT" });
    await put("990000000101", "Ride", await kstDate(0), 27400);
    const sb = (await svc("strava_admin_status", [U.B])) as J;
    expect(Object.keys(sb).sort()).toEqual(["connected_at", "ok", "state"]);
    expect(sb.state).toBe("connected_other");
    expect(await svc("strava_admin_overview", [U.B, 7])).toMatchObject({ ok: false, code: "FORBIDDEN" });
    const sa = (await svc("strava_admin_status", [U.A])) as J;
    expect(sa).toMatchObject({ state: "connected", granted_scope: "activity:read_all" });
    expect(sa).toHaveProperty("next_fetch_at", null);
    expect(JSON.stringify(sa)).not.toContain(ENV.ct);
  });
});

describe("화면 값(본인): 날짜별 비교, 7일 창, 허용 칸만", () => {
  it("같음·차이·안 적음·쉬는 날, 하루 둘이면 합으로 비교, 합계·안 적은 날, 원본 링크", async () => {
    await reset();
    await save(U.A);
    const [d0, d1, d2, d3] = [await kstDate(0), await kstDate(1), await kstDate(2), await kstDate(3)];
    await put("990000000201", "Ride", d0, 20000);
    await put("990000000202", "VirtualRide", d0, 7400); // 같은 날 합 27.4km
    await put("990000000203", "GravelRide", d1, 25100);
    await put("990000000204", "EBikeRide", d2, 20000);
    await put("990000000205", "Ride", d3, 10000);
    await exec(
      db,
      `insert into private.training_manual_entries (kst_date, action, kind, meters, entered_by) values
        ('${d0}', 'set', 'distance', 27400, '${U.A}'),
        ('${d1}', 'set', 'distance', 25000, '${U.A}'),
        ('${d3}', 'set', 'rest', null, '${U.A}');`,
    );
    const ov = (await svc("strava_admin_overview", [U.A, 7])) as { summary: J; items: J[] };
    const by = (id: string) => ov.items.find((x) => x.activity_id === id)!;
    expect((by("990000000201").manual as J).state).toBe("same");
    expect((by("990000000202").manual as J).state).toBe("same");
    expect(by("990000000203").manual).toEqual({ state: "diff", meters: 25000, diff_m: 100 });
    expect((by("990000000204").manual as J).state).toBe("missing");
    expect((by("990000000205").manual as J).state).toBe("rest");
    expect(ov.summary).toMatchObject({ days: 7, ride_count: 5, missing_days: [d2] });
    expect(Number(ov.summary.ride_km)).toBe(82.5);
    expect(by("990000000201").strava_url).toBe("https://www.strava.com/activities/990000000201");
    expect(Object.keys(by("990000000201")).sort()).toEqual(["activity_id", "date_local", "distance_m", "elevation_gain_m", "manual", "moving_time_s", "sport_type", "strava_url"]);
    // 기간 1일이면 오늘만
    const ov1 = (await svc("strava_admin_overview", [U.A, 1])) as { items: J[] };
    expect(ov1.items.map((x) => x.activity_id).sort()).toEqual(["990000000201", "990000000202"]);
    expect(await svc("strava_admin_overview", [U.A, 8])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    // 직접 입력 표는 덧붙이기만 되는 표라 정리하지 않는다(뒤 시험은 직접 입력 값을 보지 않음)
  });
  it("12 허용 칸만: 활동 표 칸 목록 고정(이름·지도·좌표·심박 칸 없음), 자전거 아니면 지움, 다른 선수는 무시", async () => {
    const cols = (await run(db, null, null, `select column_name from information_schema.columns where table_schema = 'private' and table_name = 'strava_activities' order by column_name`)).rows.map((r) => r.column_name);
    expect(cols).toEqual(["activity_id", "athlete_id", "distance_m", "elevation_gain_m", "fetched_at", "is_private", "last_ticket", "moving_time_s", "public_hold_seq", "sport_type", "start_at", "start_date_local", "visibility"]);
    await reset();
    await save(U.A);
    const d = await kstDate(0);
    expect(await put("990000000301", "Ride", d, 1000)).toBe("saved");
    expect(await put("990000000301", "Run", d, 1000)).toBe("removed");
    expect(await count("private.strava_activities")).toBe(0);
    expect(await put("990000000302", "Ride", d, 1000, "900000009")).toBe("ignored");
    expect(await count("private.strava_activities")).toBe(0);
  });
});

describe("7 7일 캐시", () => {
  it("받은 지 7일 넘은 줄은 지우기 전에도 화면에서 빠지고, purge 뒤 0줄", async () => {
    await reset();
    await save(U.A);
    await put("990000000401", "Ride", await kstDate(0), 5000);
    await put("990000000402", "Ride", await kstDate(1), 6000);
    await exec(db, "update private.strava_activities set fetched_at = now() - interval '8 days' where activity_id = 990000000402");
    const ov = (await svc("strava_admin_overview", [U.A, 7])) as { items: J[] };
    expect(ov.items.map((x) => x.activity_id)).toEqual(["990000000401"]);
    expect(await svc("strava_service_purge", [])).toMatchObject({ ok: true, activities: 1 });
    expect(await count("private.strava_activities")).toBe(1);
  });
});

describe("웹훅: 위조 무시, 삭제·철회 즉시, 대기열", () => {
  it("R2 10 구독 번호가 비었으면(구독 전) 모든 이벤트 ignored: 위조 철회·삭제로 아무것도 안 지워짐", async () => {
    await reset();
    await save(U.A);
    await put("990000000500", "Ride", await kstDate(0), 5000);
    expect(await receive({ type: "athlete", id: ATH, aspect: "update", deauth: true })).toEqual({ result: "ignored" });
    expect(await receive({ aspect: "delete", id: "990000000500" })).toEqual({ result: "ignored" });
    expect(await receive({ id: "990000000500", time: 1765000050 })).toEqual({ result: "ignored" });
    expect(await count("private.strava_activities")).toBe(1);
    expect(await count("private.strava_connection")).toBe(1);
    expect(await count("private.strava_webhook_events")).toBe(0);
  });
  it("10 선수·구독 번호가 다르면 ignored이고 표 변화 없음", async () => {
    await reset();
    await save(U.A);
    expect(await svc("strava_service_note", [false, null, "777"])).toBe(true);
    await put("990000000501", "Ride", await kstDate(0), 5000);
    expect(await receive({ owner: "900000002", aspect: "delete", id: "990000000501" })).toEqual({ result: "ignored" });
    expect(await receive({ sub: "778", aspect: "delete", id: "990000000501" })).toEqual({ result: "ignored" });
    expect(await receive({ owner: "900000002", deauth: true, type: "athlete", id: "900000002" })).toEqual({ result: "ignored" });
    expect(await count("private.strava_activities")).toBe(1);
    expect(await count("private.strava_connection")).toBe(1);
  });
  it("8 삭제 이벤트는 그 자리에서 줄을 지움", async () => {
    expect(await receive({ aspect: "delete", id: "990000000501" })).toEqual({ result: "deleted" });
    expect(await count("private.strava_activities")).toBe(0);
  });
  it("생김·바뀜은 대기열(같은 이벤트 두 번은 한 줄), 꺼내기·끝내기, 5번 실패하면 ignored", async () => {
    const q = await receive({ id: "990000000601", time: 1765000100 });
    expect(q.result).toBe("queued");
    expect((await receive({ id: "990000000601", time: 1765000100 })).id).toBeNull();
    const c1 = (await claim(5));
    expect(c1).toHaveLength(1);
    expect(await svc("strava_service_finish_event", [c1[0]!.id, true])).toBe(true);
    await receive({ id: "990000000602", time: 1765000200 });
    await exec(db, "update private.strava_webhook_events set tries = 5 where object_id = 990000000602");
    expect((await claim(5))).toHaveLength(0);
    expect((await one("select status from private.strava_webhook_events where object_id = 990000000602")).status).toBe("ignored");
    expect((await one("select last_webhook_at is not null x from private.strava_connection")).x).toBe(true);
  });
  it("R2 9 철회 이벤트는 이벤트만으로 지우지 않고 '확인 필요'만, 확인된 철회(deauthorize)는 토큰·기록·대기열을 모두 지움, 감사 기록에 봉투 없음", async () => {
    await put("990000000701", "Ride", await kstDate(0), 5000);
    await receive({ id: "990000000702", time: 1765000300 });
    expect(await receive({ type: "athlete", id: ATH, aspect: "update", deauth: true })).toEqual({ result: "verify_deauth", athlete_id: ATH });
    expect(await count("private.strava_connection")).toBe(1);
    expect(await count("private.strava_activities")).toBe(1);
    // 다른 선수 번호로는 지우지 못함
    expect(await svc("strava_service_deauthorize", ["900000002"])).toBe(false);
    expect(await count("private.strava_connection")).toBe(1);
    expect(await svc("strava_service_deauthorize", [ATH])).toBe(true);
    for (const t of TABLES) expect(await count(t), t).toBe(0);
    expect(await svc("strava_service_deauthorize", [ATH])).toBe(false);
    const audits = JSON.stringify((await run(db, null, null, "select * from public.audit_events where action like 'strava.%'")).rows);
    expect(audits).toContain("strava.deauthorized");
    for (const v of [ENV.ct, ENV2.ct, ENV.nonce, ENV.tag]) expect(audits).not.toContain(v);
  });
});

describe("9 연결 끊기, 13 갱신 경합", () => {
  it("알림 보강: 맞는 구독이어도 활동이 아니거나 번호·종류·시각이 틀리면 ignored(표 변화 0), 마지막 웹훅 시각은 맞는 구독일 때만, 없는 활동 삭제도 deleted", async () => {
    await reset();
    await save(U.A);
    expect(await svc("strava_service_note", [false, null, "777"])).toBe(true);
    await put("990000000801", "Ride", await kstDate(0), 5000);
    const last = async () => (await one("select last_webhook_at from private.strava_connection")).last_webhook_at;
    // 맞지 않는 구독은 마지막 웹훅 시각도 안 바꿈
    expect(await receive({ sub: "778", id: "990000000802" })).toEqual({ result: "ignored" });
    expect(await last()).toBeNull();
    const raw = (p: unknown[]) => svc("strava_service_receive_event", p) as Promise<J>;
    const cases: [string, unknown[]][] = [
      ["선수 바뀜(철회 아님)", ["athlete", ATH, "update", ATH, "777", 1765000300, false]],
      ["모르는 대상", ["route", "990000000801", "delete", ATH, "777", 1765000300, false]],
      ["대상 비움", [null, "990000000801", "delete", ATH, "777", 1765000300, false]],
      ["번호 비움", ["activity", null, "create", ATH, "777", 1765000300, false]],
      ["번호 0", ["activity", "0", "delete", ATH, "777", 1765000300, false]],
      ["번호 음수", ["activity", "-5", "delete", ATH, "777", 1765000300, false]],
      ["모르는 종류", ["activity", "990000000803", "rename", ATH, "777", 1765000300, false]],
      ["시각 비움", ["activity", "990000000803", "create", ATH, "777", null, false]],
      ["시각 0", ["activity", "990000000803", "update", ATH, "777", "0", false]],
      ["철회 칸 비움 = 철회 아님", ["activity", "990000000804", "rename", ATH, "777", 1765000300, null]],
    ];
    for (const [name, p] of cases) expect(await raw(p), name).toEqual({ result: "ignored" });
    // 알려진 낮은 결함: 종류가 null이면 `not in`이 NULL이라 걸러지지 않고 대기열 insert에서 NOT NULL 오류(전체 되돌림, 표 변화 0).
    // 웹훅 경로는 parseWebhookEvent가 종류를 글자로 강제해 여기까지 오지 못한다(서버 시험 "모양 틀리면 400").
    // 고칠 때는 새 migration에서 coalesce(p_aspect_type, '') not in (...)로 바꾸고 이 단언을 ignored로 바꾼다.
    await expect(raw(["activity", "990000000803", null, ATH, "777", 1765000300, false])).rejects.toThrow(/aspect_type/);
    expect(await count("private.strava_activities")).toBe(1);
    expect(await count("private.strava_webhook_events")).toBe(0);
    expect(await count("private.strava_connection")).toBe(1);
    // 맞는 구독의 이벤트는(무시되더라도) 마지막 웹훅 시각을 남김: 구독이 살아 있다는 표시
    expect(await last()).not.toBeNull();
    // 없는 활동 삭제는 오류 없이 deleted, 있는 활동은 그대로
    expect(await receive({ aspect: "delete", id: "990000000999" })).toEqual({ result: "deleted" });
    expect(await count("private.strava_activities")).toBe(1);
    // 철회 칸 true는 대상·종류와 상관없이 확인 필요(삭제 0)
    expect(await raw(["activity", "990000000801", "delete", ATH, "777", 1765000300, true])).toEqual({ result: "verify_deauth", athlete_id: ATH });
    expect(await count("private.strava_activities")).toBe(1);
  });
  it("R2 끊기는 연결한 본인만(결정 12-10): 다른 관리자는 FORBIDDEN이고 아무것도 안 지워짐, 본인은 사유 필요, 모두 지움", async () => {
    await reset();
    await save(U.A);
    await put("990000000801", "Ride", await kstDate(0), 5000);
    expect(await svc("strava_admin_disconnect", [U.A, "  "])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await svc("strava_admin_disconnect", [U.B, "정리"])).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(await count("private.strava_connection")).toBe(1);
    expect(await count("private.strava_activities")).toBe(1);
    expect(await svc("strava_admin_disconnect", [U.A, "정리"])).toEqual({ ok: true, removed: true });
    for (const t of TABLES) expect(await count(t), t).toBe(0);
    expect(await svc("strava_admin_disconnect", [U.B, "정리"])).toEqual({ ok: true, removed: false });
    expect(await svc("strava_admin_status", [U.A])).toEqual({ ok: true, state: "not_connected" });
  });
  it("기대 version이 다르면 CONFLICT, 맞으면 version+1, 다시 연결 필요 표시는 갱신 성공 때 풀림", async () => {
    await reset();
    await save(U.A);
    const exp = new Date(Date.now() + 6 * 3600e3).toISOString();
    expect(await svc("strava_service_rotate_token", [9, ENV2.kv, ENV2.av, ENV2.ct, ENV2.nonce, ENV2.tag, exp])).toEqual({ ok: false, code: "CONFLICT" });
    expect(await svc("strava_service_rotate_token", [1, ENV2.kv, ENV2.av, ENV2.ct, ENV2.nonce, ENV2.tag, exp])).toEqual({ ok: true, version: 2 });
    expect(await svc("strava_service_mark_reauth", [1])).toBe(false);
    expect(await svc("strava_service_mark_reauth", [2])).toBe(true);
    expect((await svc("strava_admin_status", [U.A])) as J).toMatchObject({ state: "needs_reauth" });
    expect(await svc("strava_service_rotate_token", [2, ENV.kv, ENV.av, ENV.ct, ENV.nonce, ENV.tag, exp])).toEqual({ ok: true, version: 3 });
    expect((await svc("strava_admin_status", [U.A])) as J).toMatchObject({ state: "connected" });
    const tok = (await run(db, "service_role", null, "select * from public.strava_service_read_token()")).rows[0]!;
    expect(tok.ciphertext).toBe(ENV.ct);
    expect(Number(tok.version)).toBe(3);
    await reset();
    expect(await svc("strava_service_rotate_token", [3, ENV.kv, ENV.av, ENV.ct, ENV.nonce, ENV.tag, exp])).toEqual({ ok: false, code: "NOT_CONNECTED" });
  });
  it("같은 관리자가 다른 선수로 다시 연결하면 옛 기록을 지움, 감사는 connect·reconnect", async () => {
    await reset();
    await exec(db, "delete from public.audit_events where action like 'strava.%'");
    await save(U.A);
    await put("990000000901", "Ride", await kstDate(0), 5000);
    expect(await save(U.A, "900000003")).toMatchObject({ ok: true, version: 2 });
    expect(await count("private.strava_activities")).toBe(0);
    const acts = (await run(db, null, null, "select action from public.audit_events where action like 'strava.%' order by id")).rows.map((r) => r.action);
    expect(acts).toEqual(["strava.connect", "strava.reconnect"]);
  });
  it("next_fetch_at: 받은 지 15분 안이면 그 시각, 한도 멈춤이 더 늦으면 그 시각", async () => {
    await reset();
    await save(U.A);
    await svc("strava_service_note", [true, null, null]);
    const s1 = (await svc("strava_admin_status", [U.A])) as J;
    const t1 = Date.parse(String(s1.next_fetch_at)) - Date.parse(String(s1.last_sync_at));
    expect(Math.round(t1 / 60000)).toBe(15);
    const later = new Date(Date.now() + 40 * 60000).toISOString();
    await svc("strava_service_note", [false, later, null]);
    const s2 = (await svc("strava_admin_status", [U.A])) as J;
    expect(Date.parse(String(s2.next_fetch_at))).toBe(Date.parse(later));
  });
});

describe("3 공개 훈련 값 불변", () => {
  it("Strava 기록을 넣어도 training_public_snapshot(anon) 결과가 같음, 직접 입력 저장 함수 본문에 strava 글자 0", async () => {
    await reset();
    const before = JSON.stringify((await run(db, "anon", null, "select public.training_public_snapshot() s")).rows);
    await save(U.A);
    for (let i = 0; i < 5; i++) await put(`99000000100${i}`, "Ride", await kstDate(i), 30000 + i);
    const after = JSON.stringify((await run(db, "anon", null, "select public.training_public_snapshot() s")).rows);
    expect(after).toBe(before);
    const bodies = (await run(db, null, null, `select p.proname, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'training\\_%'`)).rows;
    expect(bodies.length).toBeGreaterThan(5);
    for (const b of bodies) expect(String(b.prosrc).toLowerCase(), String(b.proname)).not.toContain("strava");
  });
});

// ---------------------------------------------------------------------
async function dbUpTo(through: boolean): Promise<Db> {
  const d = await emptyDb();
  await d.exec(readFileSync(join(ROOT, "tests", "db", "supabase-stub.sql"), "utf8"));
  for (const f of migrationFiles()) {
    const name = basename(f);
    if (name < MIG_NAME || (through && name === MIG_NAME)) await d.exec(readFileSync(f, "utf8"));
  }
  return d;
}
const SNAP = `
select 'fn' k, n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' v, md5(p.prosrc) x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')
union all select 'fpriv', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || r.rolname, has_function_privilege(r.oid, p.oid, 'EXECUTE')::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r where n.nspname = 'public' and r.rolname in ('anon', 'authenticated', 'service_role')
union all select 'con', r.relname || '.' || co.conname, pg_get_constraintdef(co.oid) from pg_constraint co join pg_class r on r.oid = co.conrelid join pg_namespace n on n.oid = r.relnamespace where n.nspname in ('public', 'private') and co.contype <> 'n'
union all select 'rel', n.nspname || '.' || c.relname, c.relkind::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'private') and c.relkind in ('r', 'i')
order by 1, 2, 3`;
const snap = async (d: Db) => (await d.query(SNAP)).rows.map((r) => `${r.k} ${r.v} ${r.x}`).join("\n");
const pre = async (d: Db) => {
  const r = (await d.exec(ops("PRECHECK.sql"))) as { rows: Record<string, unknown>[] }[];
  return r[r.length - 1]!.rows[0]!;
};
const fails = async (d: Db, sql: string) => {
  try {
    await d.exec(sql);
    return null;
  } catch (e) {
    await d.exec("rollback").catch(() => undefined);
    return String((e as Error).message);
  }
};

describe("14 운영 준비물 왕복", () => {
  it("APPLY 가운데는 migration 바이트 그대로", () => {
    const a = ops("APPLY.sql");
    const mig = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
    expect(a.slice(a.indexOf("begin;\n") + "begin;\n".length, a.lastIndexOf("commit;\n"))).toBe(mig);
  });
  it("before → APPLY → after(새로 만든 DB와 같음) → 다시 APPLY 멈춤 → ROLLBACK → 적용 전과 같음 → 다시 ROLLBACK 멈춤", async () => {
    const d = await dbUpTo(false);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false, kinds_old: true });
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await pre(d)).toMatchObject({ state: "after", applied_ok: true, tables: 3, funcs: 15, sr_exec: 15, client_exec: 0, table_open: 0, kinds_new: true });
    const ref = await dbUpTo(true);
    expect(await snap(d)).toBe(await snap(ref));
    await ref.close();
    const s1 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("STRAVA-ADMIN 멈춤");
    expect(await snap(d)).toBe(s1);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await snap(d)).toBe(s0);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("STRAVA-ADMIN ROLLBACK 멈춤");
    await d.close();
  });
  it("허브 migration이 먼저 들어가 wordpress_app_password가 있어도 APPLY·ROLLBACK 왕복, 허브 칸은 남음", async () => {
    const d = await dbUpTo(false);
    const hubList = `'openai_api_key', 'threads_app_id', 'threads_app_secret', 'instagram_app_id', 'instagram_app_secret', 'gemini_api_key', 'perplexity_api_key', 'anthropic_api_key', 'apify_api_key', 'youtube_api_key', 'pixabay_api_key', 'pexels_api_key', 'cronjob_org_api_key', 'facebook_app_id', 'facebook_app_secret', 'instagram_unified_config_id', 'wordpress_app_password'`;
    await d.exec(`alter table public.distribution_operator_api_keys drop constraint distribution_operator_api_keys_provider_check;
      alter table public.distribution_operator_api_keys add constraint distribution_operator_api_keys_provider_check check (provider in (${hubList}));`);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, hub: true });
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await pre(d)).toMatchObject({ state: "after", applied_ok: true, hub: true });
    const kinds = async () => String((await d.query(`select pg_get_constraintdef(oid) s from pg_constraint where conname = 'distribution_operator_api_keys_provider_check'`)).rows[0]!.s);
    expect(await kinds()).toContain("wordpress_app_password");
    expect(await kinds()).toContain("strava_client_secret");
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await snap(d)).toBe(s0);
    expect(await kinds()).toContain("wordpress_app_password");
    expect(await kinds()).not.toContain("strava");
    await d.close();
  });
  it("키 저장소 provider 목록이 예상과 다르면 APPLY 멈춤, Strava 키가 남아 있으면 ROLLBACK 멈춤", async () => {
    const d = await dbUpTo(false);
    await d.exec(`alter table public.distribution_operator_api_keys drop constraint distribution_operator_api_keys_provider_check;
      alter table public.distribution_operator_api_keys add constraint distribution_operator_api_keys_provider_check check (provider in ('openai_api_key'));`);
    expect(await pre(d)).toMatchObject({ state: "partial", ok_to_apply: false });
    expect(await fails(d, ops("APPLY.sql"))).toContain("provider 목록");
    await d.close();
    const e = await dbUpTo(true);
    await e.exec(`insert into auth.users (id, email_confirmed_at) values ('${U.A}', now());
      update public.profiles set approval_status = 'approved' where id = '${U.A}';
      insert into public.role_assignments (user_id, role) values ('${U.A}', 'admin');
      select * from public.distribution_save_operator_api_key('${U.A}', 'strava_client_id', 1, 1, 'QUFBQQ==', '${ENV.nonce}', '${ENV.tag}');`);
    expect(await fails(e, ops("ROLLBACK.sql"))).toContain("Strava 키가 남아");
    expect((await pre(e)).applied_ok).toBe(true);
    await e.close();
  });
});
