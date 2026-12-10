/**
 * HOME-STRAVA 공개 읽기(20261211150000_strava_public_snapshot.sql) — 모두 가짜 자료(선수 900000001, 활동 99100000000x).
 * 기본 닫힘 · everyone만 · 옛 줄(visibility null)과 private=false만은 숨김 · 바뀜 이벤트 즉시 숨김 · 공개→비공개 · 삭제 · 철회 · 재연결 필요
 * · 관리자 자격 잃음 · 7일 · 기준 행 없이 stale 금지 · 응답 칸 고정 · 스위치 권한 · 직접 표 읽기 0 · 관리자 화면 함수 불변
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const U = {
  A: "00000000-0000-4000-8000-0000000058a1", // 연결한 관리자
  B: "00000000-0000-4000-8000-0000000058b1", // 다른 승인 관리자
  M: "00000000-0000-4000-8000-0000000058c1", // 회원
} as const;
const ATH = "900000001";
const ENV = { kv: 1, av: 1, ct: "RkFLRUZBS0VGQUtFRkFLRQ==", nonce: "MTIzNDU2Nzg5MDEy", tag: "MTIzNDU2Nzg5MDEyMzQ1Ng==" };
type J = Record<string, unknown>;
let db: Db;

async function as(role: "service_role" | "anon" | "authenticated", fn: string, params: unknown[] = []): Promise<unknown> {
  const ph = params.map((_, i) => `$${i + 1}`).join(", ");
  await db.exec("begin");
  try {
    await db.exec(`set local role ${role}`);
    const r = await db.query(`select public.${fn}(${ph}) r`, params);
    await db.exec("commit");
    return r.rows[0]!.r;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const svc = (fn: string, params: unknown[]) => as("service_role", fn, params);
const snap = () => as("anon", "strava_public_snapshot") as Promise<J | null>;
const one = async (sql: string, params: unknown[] = []) => (await run(db, null, null, sql, params)).rows[0] ?? {};
const kst = async (offset: number) => String((await one(`select to_char((now() at time zone 'Asia/Seoul')::date - $1::int, 'YYYY-MM-DD') d`, [offset])).d);
const connect = (state = "connected", actor: string = U.A) =>
  svc("strava_service_save_connection", [actor, ATH, "activity:read", state, ENV.kv, ENV.av, ENV.ct, ENV.nonce, ENV.tag, new Date(Date.now() + 6 * 3600e3).toISOString()]);
/** 수집 표: 기본은 넣기 직전에 새로 받은 번호(정상 수집). ticket을 주면 그 번호(먼저 시작한 수집), null이면 번호 없음. */
const ticket = async () => String(await svc("strava_service_fetch_ticket", []));
const put = async (
  id: string, date: string, meters: number, visibility: string | null,
  opts: { priv?: boolean; sport?: string; moving?: number; hour?: string; ticket?: string | null } = {},
) =>
  svc("strava_service_put_activity", [ATH, id, opts.sport ?? "Ride", date, `${date}T${opts.hour ?? "07"}:00:00+09:00`, meters, opts.moving ?? 3600, 100, opts.priv ?? false, visibility,
    opts.ticket === undefined ? await ticket() : opts.ticket]);
const recv = (id: string, aspect: string, time: number, owner = ATH) => svc("strava_service_receive_event", ["activity", id, aspect, owner, "777", time, false]) as Promise<J>;
const setPublic = (actor: string, on: boolean) => svc("strava_admin_set_public", [actor, on]) as Promise<J>;
const reset = async () =>
  exec(db, "delete from private.strava_webhook_events; delete from private.strava_activities; delete from private.strava_connection; update private.strava_public_settings set enabled = false;");
async function openWith() {
  await reset();
  await connect();
  await exec(db, "update private.strava_connection set last_sync_at = now(), subscription_id = 777 where id = 1");
  expect((await setPublic(U.A, true)).ok).toBe(true);
}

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

describe("권한과 기본 닫힘", () => {
  it("공개 함수만 anon·authenticated 실행, 스위치·넣기 함수는 service_role만, 새 표·활동 표 직접 읽기는 42501", async () => {
    for (const r of ["anon", "authenticated"]) {
      expect((await one(`select has_function_privilege('${r}', 'public.strava_public_snapshot()', 'execute') x`)).x).toBe(true);
      expect((await one(`select has_function_privilege('${r}', 'public.strava_admin_set_public(uuid, boolean)', 'execute') x`)).x).toBe(false);
      for (const t of ["private.strava_public_settings", "private.strava_activities"]) {
        expect((await one(`select has_table_privilege('${r}', '${t}', 'select') x`)).x, `${r} ${t}`).toBe(false);
      }
    }
    expect((await one(`select has_function_privilege('service_role', 'public.strava_public_snapshot()', 'execute') x`)).x).toBe(false);
    await expect(as("anon", "strava_admin_set_public", [U.A, true])).rejects.toThrow();
    for (const r of ["anon", "authenticated"]) {
      expect((await one(`select has_function_privilege('${r}', 'public.strava_service_fetch_ticket()', 'execute') x`)).x).toBe(false);
      expect((await one(`select has_table_privilege('${r}', 'private.strava_activity_tombstones', 'select') x`)).x).toBe(false);
    }
    expect((await one(`select has_function_privilege('service_role', 'public.strava_service_fetch_ticket()', 'execute') x`)).x).toBe(true);
    // 9칸 옛 판은 없고 10칸 판 하나만
    expect(Number((await one(`select count(*)::int n from pg_proc where proname = 'strava_service_put_activity'`)).n)).toBe(1);
  });
  it("기본은 꺼짐: 연결·공개 활동이 있어도 null", async () => {
    await reset();
    await connect();
    await exec(db, "update private.strava_connection set last_sync_at = now() where id = 1");
    await put("991000000001", await kst(0), 40000, "everyone");
    expect(await snap()).toBeNull();
    expect((await one("select enabled from private.strava_public_settings where id = 1")).enabled).toBe(false);
  });
  it("스위치: 켜기는 연결한 본인만(다른 관리자 FORBIDDEN, 연결 없으면 NOT_CONNECTED, 회원은 예외), 끄기는 승인 관리자 누구나, 감사 기록", async () => {
    await reset();
    expect((await setPublic(U.A, true)).code).toBe("NOT_CONNECTED");
    await connect();
    expect((await setPublic(U.B, true)).code).toBe("FORBIDDEN");
    await expect(setPublic(U.M, true)).rejects.toThrow();
    expect((await setPublic(U.A, true)).ok).toBe(true);
    expect((await setPublic(U.B, false)).ok).toBe(true);
    expect((await one("select enabled from private.strava_public_settings where id = 1")).enabled).toBe(false);
    const acts = (await run(db, null, null, "select action from public.audit_events where action like 'strava.public%' order by created_at, id")).rows.map((r) => r.action);
    expect(acts.slice(-2)).toEqual(["strava.public_on", "strava.public_off"]);
  });
});

describe("공개 범위", () => {
  it("everyone만: followers_only·only_me·null(옛 줄, 모름)·is_private=true는 목록·합계·날짜 어디에도 없음", async () => {
    await openWith();
    const d0 = await kst(0);
    await put("991000000011", d0, 40000, "everyone");
    await put("991000000012", d0, 11111, "followers_only");
    await put("991000000013", d0, 22222, "only_me");
    await put("991000000014", d0, 33333, null);
    await put("991000000015", d0, 44444, "everyone", { priv: true });
    await put("991000000016", d0, 55555, "Everyone"); // 모르는 글자는 null로 저장
    expect((await one("select visibility from private.strava_activities where activity_id = 991000000016")).visibility).toBeNull();
    const s = (await snap())!;
    expect((s.activities as J[]).map((a) => a.id)).toEqual(["991000000011"]);
    expect((s.summary as J).ride_m).toBe(40000);
    expect((s.days as J[]).at(-1)).toEqual({ date: d0, ride_m: 40000, goal_met: true });
  });
  it("옛 줄(migration 전 저장, visibility 칸 없음)은 private=false여도 공개 안 됨: 옛 9칸 호출 모양(기본값 null)으로 넣은 줄", async () => {
    await openWith();
    await svc("strava_service_put_activity", [ATH, "991000000021", "Ride", await kst(0), `${await kst(0)}T07:00:00+09:00`, 30000, 3600, 100, false]);
    expect(await snap()).toBeNull();
  });
  it("공개 → 비공개: 바뀜 이벤트가 오면 다시 받기 전에도 바로 빠지고, 다시 받은 값이 followers_only면 계속 빠짐, everyone으로 돌아오면 다시 보임", async () => {
    await openWith();
    const d0 = await kst(0);
    await put("991000000031", d0, 20000, "everyone");
    await put("991000000032", d0, 10000, "everyone", { hour: "09" });
    expect(((await snap())!.activities as J[]).length).toBe(2);
    const ev = (await svc("strava_service_receive_event", ["activity", "991000000031", "update", ATH, "777", 1765000000, false])) as J;
    expect(ev.result).toBe("queued");
    expect(((await snap())!.activities as J[]).map((a) => a.id)).toEqual(["991000000032"]);
    await put("991000000031", d0, 20000, "followers_only");
    expect(((await snap())!.activities as J[]).map((a) => a.id)).toEqual(["991000000032"]);
    await put("991000000031", d0, 20000, "everyone");
    expect(((await snap())!.activities as J[]).length).toBe(2);
    // 다른 선수 번호의 바뀜은 무시되고 아무것도 숨기지 않음
    await svc("strava_service_receive_event", ["activity", "991000000032", "update", "900000009", "777", 1765000001, false]);
    expect(((await snap())!.activities as J[]).length).toBe(2);
  });
  it("삭제 이벤트·비자전거로 바뀜(removed)은 즉시 빠지고, 남은 공개 활동이 0이면 null(기준 행 없이 값 없음)", async () => {
    await openWith();
    const d0 = await kst(0);
    await put("991000000041", d0, 20000, "everyone");
    await put("991000000042", d0, 15000, "everyone");
    await svc("strava_service_receive_event", ["activity", "991000000041", "delete", ATH, "777", 1765000002, false]);
    expect(((await snap())!.activities as J[]).map((a) => a.id)).toEqual(["991000000042"]);
    expect(await put("991000000042", d0, 15000, "everyone", { sport: "Run" })).toBe("removed");
    expect(await snap()).toBeNull();
  });
  it("철회(확인된 deauthorize)·끊기·탈퇴(연결 지워짐)·재연결 필요·관리자 자격 잃음은 모두 null", async () => {
    const d0 = await kst(0);
    await openWith();
    await put("991000000051", d0, 20000, "everyone");
    expect(await snap()).not.toBeNull();
    await svc("strava_service_deauthorize", [ATH]);
    expect(await snap()).toBeNull();

    await openWith();
    await put("991000000052", d0, 20000, "everyone");
    await exec(db, "update private.strava_connection set state = 'needs_reauth' where id = 1");
    expect(await snap()).toBeNull();
    await exec(db, "update private.strava_connection set state = 'limited_scope' where id = 1");
    expect(await snap()).not.toBeNull();

    await exec(db, `update public.profiles set approval_status = 'suspended' where id = '${U.A}'`).catch(async () => {
      await exec(db, `delete from public.role_assignments where user_id = '${U.A}'`);
    });
    expect(await snap()).toBeNull();
    await exec(db, `update public.profiles set approval_status = 'approved' where id = '${U.A}'`);
    await exec(db, `insert into public.role_assignments (user_id, role) values ('${U.A}', 'admin') on conflict do nothing`);
    expect(await snap()).not.toBeNull();
    await exec(db, `delete from public.role_assignments where user_id = '${U.A}' and role = 'admin'`);
    expect(await snap()).toBeNull();
    await exec(db, `insert into public.role_assignments (user_id, role) values ('${U.A}', 'admin')`);

    await svc("strava_admin_disconnect", [U.A, "시험"]);
    expect(await snap()).toBeNull();
  });
  it("7일: 한국 날짜 6일 전까지 포함, 7일 전 제외, 받은 지 7일 넘은 줄 제외, 미래 날짜 제외", async () => {
    await openWith();
    await put("991000000061", await kst(6), 10000, "everyone");
    await put("991000000062", await kst(7), 99999, "everyone");
    await put("991000000063", await kst(-1), 88888, "everyone");
    await put("991000000064", await kst(1), 5000, "everyone");
    await exec(db, "update private.strava_activities set fetched_at = now() - interval '8 days' where activity_id = 991000000064");
    const s = (await snap())!;
    expect((s.activities as J[]).map((a) => a.id)).toEqual(["991000000061"]);
    expect(s.period).toEqual({ from: await kst(6), to: await kst(0) });
    expect((s.days as J[]).map((d) => d.date)).toEqual([6, 5, 4, 3, 2, 1, 0].map(() => expect.any(String)));
    expect((s.days as J[])[0]).toEqual({ date: await kst(6), ride_m: 10000, goal_met: false });
    expect(s.today_ridden).toBe(false);
  });
  it("stale은 마지막 동기화가 26시간 넘을 때만이고 공개 행이 있을 때만(행 없으면 null)", async () => {
    await openWith();
    await exec(db, "update private.strava_connection set last_sync_at = now() - interval '30 hours' where id = 1");
    expect(await snap()).toBeNull();
    await put("991000000071", await kst(1), 10000, "everyone");
    await exec(db, "update private.strava_activities set fetched_at = now() - interval '30 hours'; update private.strava_connection set last_sync_at = now() - interval '30 hours' where id = 1");
    expect((await snap())!.state).toBe("stale");
    await exec(db, "update private.strava_connection set last_sync_at = now() - interval '2 hours' where id = 1");
    expect((await snap())!.state).toBe("ok");
  });
});

describe("응답 모양", () => {
  it("칸 고정(선수 번호·이름·위치·토큰 없음), 합계·평균 속도·날짜별·최신순·링크", async () => {
    await openWith();
    const d0 = await kst(0);
    const d1 = await kst(1);
    await put("991000000081", d1, 30000, "everyone", { moving: 3600 });
    await put("991000000082", d0, 25000, "everyone", { moving: 3000, hour: "06" });
    await put("991000000083", d0, 15000, "everyone", { moving: 0, hour: "18" });
    const s = (await snap())!;
    expect(Object.keys(s).sort()).toEqual(["activities", "activities_truncated", "days", "period", "state", "summary", "synced_at", "today_ridden", "v"]);
    expect(s.v).toBe(1);
    expect(s.activities_truncated).toBe(false);
    expect(s.today_ridden).toBe(true);
    expect(s.summary).toEqual({ ride_m: 70000, ride_days: 2, moving_time_s: 6600, elevation_gain_m: 300, avg_speed_kmh: 38.2 });
    const acts = s.activities as J[];
    expect(acts.map((a) => a.id)).toEqual(["991000000083", "991000000082", "991000000081"]);
    expect(Object.keys(acts[0]!).sort()).toEqual(["avg_speed_kmh", "date", "distance_m", "elevation_gain_m", "id", "moving_time_s", "sport_type", "strava_url"]);
    expect(acts[0]!.avg_speed_kmh).toBeNull();
    expect(acts[1]!.avg_speed_kmh).toBe(30);
    expect(acts[2]!.strava_url).toBe("https://www.strava.com/activities/991000000081");
    expect((s.days as J[]).slice(-2)).toEqual([{ date: d1, ride_m: 30000, goal_met: false }, { date: d0, ride_m: 40000, goal_met: true }]);
    const text = JSON.stringify(s);
    expect(text).not.toContain(ATH);
    expect(text).not.toMatch(/athlete|token|scope|name|polyline|latlng/i);
  });
  it("목록은 100개까지, 넘으면 activities_truncated=true이고 합계는 전체", async () => {
    await openWith();
    const d0 = await kst(0);
    await exec(
      db,
      `insert into private.strava_activities (activity_id, athlete_id, sport_type, start_date_local, start_at, distance_m, moving_time_s, elevation_gain_m, is_private, visibility, last_ticket)
       select 992000000000 + i, ${ATH}, 'Ride', '${d0}', now() - make_interval(mins => i), 100, 60, 0, false, 'everyone', ${await ticket()} from generate_series(1, 101) i`,
    );
    const s = (await snap())!;
    expect((s.activities as J[]).length).toBe(100);
    expect(s.activities_truncated).toBe(true);
    expect((s.summary as J).ride_m).toBe(10100);
  });
  it("관리자 화면 함수·홈 수동 훈련 공개 함수는 그대로(공개 스위치를 켜도 training_public_snapshot 결과 불변)", async () => {
    await reset();
    const before = await as("anon", "training_public_snapshot");
    await openWith();
    await put("991000000091", await kst(0), 40000, "everyone");
    expect(await as("anon", "training_public_snapshot")).toEqual(before);
    const ov = (await svc("strava_admin_overview", [U.A, 7])) as J;
    expect(ov.ok).toBe(true);
    expect((ov.items as J[]).length).toBe(1);
  });
});

const vis = async (id: string) => {
  const r = (await run(db, null, null, `select visibility from private.strava_activities where activity_id = $1`, [id])).rows[0];
  return r ? r.visibility : "(줄 없음)";
};
const rowCount = async (id: string) => Number((await one(`select count(*)::int n from private.strava_activities where activity_id = $1`, [id])).n);

describe("R2 수집과 웹훅 순서(먼저 시작한 응답은 공개를 되살리지 못함)", () => {
  it("바뀜 뒤에 도착한 먼저 시작한 응답: visibility null로 저장(값은 갱신), 바뀜 뒤 새로 시작한 응답만 공개 복원", async () => {
    await openWith();
    const d0 = await kst(0);
    await put("991000000101", d0, 20000, "everyone");
    const early = await ticket(); // 바뀜 전에 시작한 수집
    expect((await recv("991000000101", "update", 1765000101)).result).toBe("queued");
    expect(await vis("991000000101")).toBeNull();
    expect(await put("991000000101", d0, 21000, "everyone", { ticket: early })).toBe("saved");
    expect(await vis("991000000101")).toBeNull();
    expect(Number((await one("select distance_m from private.strava_activities where activity_id = 991000000101")).distance_m)).toBe(21000);
    expect(await snap()).toBeNull();
    // 바뀜 뒤 새 조회(대기열 처리)만 되살림
    expect(await put("991000000101", d0, 21000, "everyone")).toBe("saved");
    expect(await vis("991000000101")).toBe("everyone");
    expect(((await snap())!.activities as J[]).length).toBe(1);
    // R3: 더 새 조회가 반영된 뒤에 도착한 먼저 시작한 응답은 아무것도 바꾸지 못함(stale, 값·공개 범위 그대로)
    expect(await put("991000000101", d0, 99999, "everyone", { ticket: early })).toBe("stale");
    expect(await vis("991000000101")).toBe("everyone");
    expect(Number((await one("select distance_m from private.strava_activities where activity_id = 991000000101")).distance_m)).toBe(21000);
  });
  it("R3 같은 활동: 더 새 응답이 비공개로 반영된 뒤 늦게 도착한 먼저 시작한 전체 공개 응답은 덮어쓰지 못함(웹훅 없이도)", async () => {
    await openWith();
    const d0 = await kst(0);
    const t1 = await ticket(); // 먼저 시작한 목록 수집(전체 공개로 보았음)
    const t2 = await ticket(); // 나중에 시작한 상세 조회(비공개로 바뀐 뒤)
    expect(await put("991000000161", d0, 20000, "only_me", { ticket: t2 })).toBe("saved");
    expect(await put("991000000161", d0, 20000, "everyone", { ticket: t1 })).toBe("stale");
    expect(await vis("991000000161")).toBe("only_me");
    expect(await snap()).toBeNull();
    // 같은 번호로 다시 와도 덮어쓰지 못함, 더 새 번호만 반영
    expect(await put("991000000161", d0, 20000, "everyone", { ticket: t2 })).toBe("stale");
    expect(await put("991000000161", d0, 20000, "followers_only")).toBe("saved");
    expect(await vis("991000000161")).toBe("followers_only");
  });
  it("R3 재연결을 가로지른 번호: 같은 계정 재연결·끊고 다시 연결 전에 받은 번호는 새 줄도, 기존 줄 갱신도, 지우기도 못함", async () => {
    await openWith();
    const d0 = await kst(0);
    await put("991000000171", d0, 20000, "followers_only");
    const before = await ticket(); // 재연결 전에 시작한 수집
    await connect(); // 같은 계정 재연결(connected_at 바뀜)
    expect(await put("991000000171", d0, 20000, "everyone", { ticket: before })).toBe("stale");
    expect(await put("991000000172", d0, 20000, "everyone", { ticket: before })).toBe("stale");
    expect(await put("991000000171", d0, 20000, "everyone", { ticket: before, sport: "Run" })).toBe("stale");
    expect(await vis("991000000171")).toBe("followers_only");
    expect(await rowCount("991000000172")).toBe(0);
    // 끊고 다시 연결해도 마찬가지
    const before2 = await ticket();
    await svc("strava_admin_disconnect", [U.A, "시험"]);
    await connect();
    expect(await put("991000000173", d0, 20000, "everyone", { ticket: before2 })).toBe("stale");
    // 재연결 뒤 받은 번호는 정상
    expect(await put("991000000173", d0, 20000, "everyone")).toBe("saved");
    // 토큰 갱신·동기화 기록·웹훅 시각 갱신은 세대를 바꾸지 않음(하한 그대로)
    const floor = String((await one("select ticket_floor::text f from private.strava_connection")).f);
    await exec(db, "update private.strava_connection set last_sync_at = now(), last_webhook_at = now(), version = version + 1 where id = 1");
    expect(String((await one("select ticket_floor::text f from private.strava_connection")).f)).toBe(floor);
  });
  it("같은 계정 재연결 후 새 승인도 이전 세대 공개 캐시를 노출하지 않는다", async () => {
    await openWith();
    const day = await kst(0);
    await put("991000000181", day, 20000, "everyone");
    expect(await snap()).not.toBeNull();
    await connect();
    await svc("strava_admin_set_public", [U.A, true]);
    expect(await vis("991000000181")).toBe("everyone");
    expect(await snap()).toBeNull();
    await put("991000000181", day, 18000, "everyone");
    expect(await snap()).toMatchObject({ summary: { ride_m: 18000 } });
  });
  it("삭제 뒤에 도착한 먼저 시작한 응답: 줄을 다시 만들지 못함(stale), 삭제 뒤 시작한 새 조회만 다시 만듦", async () => {
    await openWith();
    const d0 = await kst(0);
    await put("991000000111", d0, 20000, "everyone");
    const early = await ticket();
    expect((await recv("991000000111", "delete", 1765000111)).result).toBe("deleted");
    expect(await put("991000000111", d0, 20000, "everyone", { ticket: early })).toBe("stale");
    expect(await rowCount("991000000111")).toBe(0);
    expect(await snap()).toBeNull();
    // 번호 없는 옛 호출(9칸·10칸)도 되살리지 못함
    await svc("strava_service_put_activity", [ATH, "991000000111", "Ride", d0, `${d0}T07:00:00+09:00`, 20000, 3600, 100, false]);
    expect(await rowCount("991000000111")).toBe(0);
    expect(await put("991000000111", d0, 20000, "everyone", { ticket: null })).toBe("stale");
    expect(await put("991000000111", d0, 20000, "everyone")).toBe("saved");
    expect(await vis("991000000111")).toBe("everyone");
  });
  it("줄이 생기기 전에 온 바뀜: 그 전에 시작한 목록 응답은 줄을 만들지 못하고, 대기열의 새 조회가 만든다", async () => {
    await openWith();
    const d0 = await kst(0);
    const early = await ticket();
    expect((await recv("991000000121", "update", 1765000121)).result).toBe("queued");
    expect(await put("991000000121", d0, 30000, "everyone", { ticket: early })).toBe("stale");
    expect(await rowCount("991000000121")).toBe(0);
    expect(await put("991000000121", d0, 30000, "only_me")).toBe("saved");
    expect(await snap()).toBeNull();
  });
  it("자전거가 아니게 바뀌어 지운 줄(removed)도 묘비: 먼저 시작한 응답은 되살리지 못함", async () => {
    await openWith();
    const d0 = await kst(0);
    await put("991000000131", d0, 20000, "everyone");
    const early = await ticket();
    expect(await put("991000000131", d0, 20000, "everyone", { sport: "Run" })).toBe("removed");
    expect(await put("991000000131", d0, 20000, "everyone", { ticket: early })).toBe("stale");
    expect(await rowCount("991000000131")).toBe(0);
  });
  it("번호 없는 호출은 공개 근거 없음: 10칸(visibility만)·9칸 모두 null, 다른 선수의 바뀜·삭제는 표식·묘비를 남기지 않음", async () => {
    await openWith();
    const d0 = await kst(0);
    await put("991000000141", d0, 20000, "everyone", { ticket: null });
    expect(await vis("991000000141")).toBeNull();
    await svc("strava_service_put_activity", [ATH, "991000000141", "Ride", d0, `${d0}T07:00:00+09:00`, 20000, 3600, 100, false, "everyone"]);
    expect(await vis("991000000141")).toBeNull();
    await put("991000000141", d0, 20000, "everyone");
    expect(await vis("991000000141")).toBe("everyone");
    expect((await recv("991000000141", "update", 1765000141, "900000009")).result).toBe("ignored");
    expect((await recv("991000000141", "delete", 1765000142, "900000009")).result).toBe("ignored");
    expect(await vis("991000000141")).toBe("everyone");
    expect(Number((await one("select count(*)::int n from private.strava_activity_tombstones")).n)).toBe(0);
  });
  it("묘비는 7일 정리·끊기·철회 때 함께 지워짐, 쓰기 함수는 연결 줄을 잠가 차례로만 씀", async () => {
    await openWith();
    const d0 = await kst(0);
    await put("991000000151", d0, 20000, "everyone");
    await recv("991000000151", "delete", 1765000151);
    await recv("991000000152", "delete", 1765000152);
    await exec(db, "update private.strava_activity_tombstones set removed_at = now() - interval '8 days' where activity_id = 991000000152");
    await svc("strava_service_purge", []);
    expect((await run(db, null, null, "select activity_id::text a from private.strava_activity_tombstones")).rows.map((r) => r.a)).toEqual(["991000000151"]);
    await svc("strava_admin_disconnect", [U.A, "시험"]);
    expect(Number((await one("select count(*)::int n from private.strava_activity_tombstones")).n)).toBe(0);
    await openWith();
    await recv("991000000153", "delete", 1765000153);
    await svc("strava_service_deauthorize", [ATH]);
    expect(Number((await one("select count(*)::int n from private.strava_activity_tombstones")).n)).toBe(0);
    for (const f of ["strava_service_put_activity", "strava_service_receive_event"]) {
      const src = String((await one(`select prosrc from pg_proc where proname = $1`, [f])).prosrc);
      expect(src, f).toMatch(/from private\.strava_connection( [a-z]+)? where ([a-z]+\.)?id = 1 for update/);
    }
  });
});

describe("R2 공개 허락은 연결 세대에 묶임", () => {
  it("같은 계정으로 다시 연결하면 새 동의와 새 수집 전에는 공개하지 않음", async () => {
    await openWith();
    await put("991000000201", await kst(0), 20000, "everyone");
    expect(await snap()).not.toBeNull();
    await connect();
    expect((await one("select enabled from private.strava_public_settings")).enabled).toBe(true);
    expect(await snap()).toBeNull();
    expect((await setPublic(U.A, true)).ok).toBe(true);
    expect(await snap()).toBeNull();
    await put("991000000201", await kst(0), 20000, "everyone");
    expect(await snap()).not.toBeNull();
  });
  it("다른 Strava 계정으로 바꿔 연결하면 null(옛 활동도 지워짐), 켜도 새 계정 공개 활동이 생겨야 값", async () => {
    await openWith();
    await put("991000000211", await kst(0), 20000, "everyone");
    await svc("strava_service_save_connection", [U.A, "900000002", "activity:read", "connected", ENV.kv, ENV.av, ENV.ct, ENV.nonce, ENV.tag, new Date(Date.now() + 6 * 3600e3).toISOString()]);
    expect(await snap()).toBeNull();
    expect((await setPublic(U.A, true)).ok).toBe(true);
    expect(await snap()).toBeNull();
  });
  it("끊은 뒤 다른 관리자 B가 연결: A가 켠 허락은 무효, B는 본인 연결이라 켤 수 있고 A는 못 켬, 누구나 끄면 세대 칸도 비움", async () => {
    await openWith();
    await put("991000000221", await kst(0), 20000, "everyone");
    await svc("strava_admin_disconnect", [U.A, "시험"]);
    await connect("connected", U.B);
    await put("991000000222", await kst(0), 20000, "everyone");
    expect(await snap()).toBeNull();
    expect((await setPublic(U.A, true)).code).toBe("FORBIDDEN");
    expect(await snap()).toBeNull();
    expect((await setPublic(U.B, true)).ok).toBe(true);
    expect(((await snap())!.activities as J[]).map((a) => a.id)).toEqual(["991000000222"]);
    expect((await setPublic(U.A, false)).ok).toBe(true);
    expect(await one("select enabled, enabled_owner, enabled_athlete, enabled_connected_at from private.strava_public_settings")).toEqual({ enabled: false, enabled_owner: null, enabled_athlete: null, enabled_connected_at: null });
    expect(await snap()).toBeNull();
  });
  it("연결한 관리자가 탈퇴(계정 삭제)하면 연결이 지워져 null, 같은 계정으로 다른 관리자가 다시 연결해도 다시 켜기 전까지 null", async () => {
    const W = "00000000-0000-4000-8000-0000000058d1";
    await reset();
    await exec(db, `insert into auth.users (id, email_confirmed_at) values ('${W}', now());
      update public.profiles set approval_status = 'approved' where id = '${W}';
      insert into public.role_assignments (user_id, role) values ('${W}', 'admin');`);
    await connect("connected", W);
    await exec(db, "update private.strava_connection set last_sync_at = now() where id = 1");
    expect((await setPublic(W, true)).ok).toBe(true);
    await put("991000000231", await kst(0), 20000, "everyone");
    expect(await snap()).not.toBeNull();
    // 감사 기록은 사용자 외래 키라 시험에서만 먼저 지운다(운영 탈퇴 절차와 무관, 연결 줄이 계정과 함께 지워지는지만 본다)
    await exec(db, `delete from public.audit_events where actor_id = '${W}'; delete from auth.users where id = '${W}'`);
    expect(Number((await one("select count(*)::int n from private.strava_connection")).n)).toBe(0);
    expect(await snap()).toBeNull();
    await connect("connected", U.A);
    await put("991000000232", await kst(0), 20000, "everyone");
    expect(await snap()).toBeNull();
  });
  it("세대 칸이 비었는데 켜짐인 줄은 표 제약으로 막힘", async () => {
    await reset();
    await expect(exec(db, "update private.strava_public_settings set enabled = true, enabled_owner = null where id = 1")).rejects.toThrow();
  });
});
