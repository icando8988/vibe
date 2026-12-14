/**
 * 20261211160000_home_content.sql — 홈 콘텐츠 편집(계약 BE-HOME-CONTENT-CONTRACT-20261211-CC-BACKEND-01).
 * 1 적용 직후 공개값 = 앱 기본값(HOME_CONTENT_DEFAULTS)과 글자까지 같음, anon도 읽음, 저장자·시각 없음
 * 2 관리자 저장 → 공개값 바로 바뀜, version +1, 감사 1줄(바뀐 키·전후·사유), 같은 내용은 unchanged(기록 없음)
 * 3 version 다르면 VERSION_CONFLICT, 검사 실패 코드(모양·길이·날짜·숫자·강조), 사유 500자
 * 4 권한: anon·회원·승인 안 된 관리자 저장/관리 읽기 거절, 표 직접 접근 불가, 감사 고치기·지우기 불가, 한 줄 고정
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";
import { HOME_CONTENT_DEFAULTS, HOME_CONTENT_LEGACY_NOTE, parseHomeContent, type HomeContentInput } from "../../src/lib/content/home-content";

const A = "00000000-0000-4000-8000-0000000081a1"; // 승인 관리자
const B = "00000000-0000-4000-8000-0000000081b1"; // 다른 승인 관리자
const P = "00000000-0000-4000-8000-0000000081c1"; // 승인 대기 관리자 역할
const M = "00000000-0000-4000-8000-0000000081d1"; // 회원
const USERS = `insert into auth.users (id, email_confirmed_at) values ('${A}', now()), ('${B}', now()), ('${P}', now()), ('${M}', now());
  update public.profiles set approval_status = 'approved' where id in ('${A}', '${B}');
  update public.profiles set approval_status = 'active' where id = '${M}';
  insert into public.role_assignments (user_id, role) values ('${A}', 'admin'), ('${B}', 'admin'), ('${P}', 'admin');`;

type J = Record<string, unknown>;
let db: Db;

async function asUser(sub: string, sql: string, params: unknown[] = []): Promise<J> {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [sub]);
    await db.exec("set local role authenticated");
    const r = await db.query(`select ${sql} r`, params);
    await db.exec("commit");
    return (r.rows[0] as J).r as J;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const pub = async () => (await run(db, "anon", null, "select public.home_content_public() s")).rows[0]?.s as J;
const overview = (who = A) => asUser(who, "public.home_content_admin_overview()");
const version = async () => Number(((await run(db, null, null, "select version from private.home_content")).rows[0] as J).version);
const events = async () => (await run(db, null, null, "select * from private.home_content_events order by id")).rows as J[];
const save = (content: unknown, v: number, reason: string | null = null, who = A) =>
  asUser(who, "public.home_content_admin_save($1::jsonb, $2, $3)", [JSON.stringify(content), v, reason]);
const errOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "OK";
  } catch (e) {
    return String((e as Error).message).split(/[:\s]/)[0];
  }
};

// 12-14 주인님 확정 문구(DEC-HOME-HERO-COPY-20261214)로 앱 기본값의 제목·소개·출항일이 바뀌었다.
// 운영에 적용된 migration 기본 행은 그대로라, 새로 만든 DB의 이 세 칸은 옛 초기값이고 앱도 그대로 보여 준다(자동으로 바꿔 보이지 않음).
// 운영 홈 문구는 관리자 화면 저장으로 바꾼다.
const SEED_HERO = {
  titleLines: ["지구 한 바퀴,", "페달로 잇는", "mission"],
  lead: "원더풀의 자전거 세계일주 도전 계획. 자전거 한 대로 대륙과 마을을 잇는 길을 준비하고, 그 이야기를 블로그·Threads·Instagram에 남길 계획입니다.",
  departureDate: "TBD",
};

function input(): HomeContentInput {
  const { trainingGoalMeters: _g, ...metrics } = HOME_CONTENT_DEFAULTS.metrics;
  void _g;
  return { hero: { ...HOME_CONTENT_DEFAULTS.hero, titleLines: [...HOME_CONTENT_DEFAULTS.hero.titleLines] }, metrics };
}

beforeAll(async () => {
  db = await freshDb();
  await exec(db, USERS);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("홈 콘텐츠 공개 읽기", () => {
  it("적용 직후 공개값 = 앱 기본값(글자까지), anon 읽기, 저장자·시각 키 없음", async () => {
    const p = await pub();
    // R4: 저장 자료는 옛 모양(ctaLabel 없음·옛 안내문) 그대로, 앱이 올려 읽으면 새 기본값과 같다
    const legacyHero: J = { ...HOME_CONTENT_DEFAULTS.hero, ...SEED_HERO, note: HOME_CONTENT_LEGACY_NOTE };
    delete legacyHero.ctaLabel;
    expect(p).toEqual({ ...HOME_CONTENT_DEFAULTS, hero: legacyHero });
    expect(parseHomeContent(p)).toEqual({ ...HOME_CONTENT_DEFAULTS, hero: { ...HOME_CONTENT_DEFAULTS.hero, ...SEED_HERO } });
    expect(Object.keys(p).sort()).toEqual(["hero", "metrics"]);
    expect(JSON.stringify(p)).not.toMatch(/updated|actor|version|reason/i);
    expect(await version()).toBe(1);
    const o = await overview();
    expect(o).toMatchObject({ version: 1, updatedAt: null, events: [] });
    expect(o.content).toEqual({ ...HOME_CONTENT_DEFAULTS, hero: legacyHero });
  });
});

describe("관리자 저장", () => {
  it("저장하면 공개값 바로 바뀜, version +1, 감사 한 줄(바뀐 키·전후·사유), 목표 거리는 하루×일수", async () => {
    const c = input();
    c.hero.titleLines = ["지구 한 바퀴,", "페달로 잇는", "꿈"];
    c.hero.departureDate = "2028-03-01";
    c.metrics.trainingDailyMeters = 40_000;
    const r = await save(c, 1, "출항일 확정");
    expect(r).toEqual({ changed: true, version: 2 });
    const p = await pub();
    expect((p.hero as J).titleLines).toEqual(["지구 한 바퀴,", "페달로 잇는", "꿈"]);
    expect((p.hero as J).departureDate).toBe("2028-03-01");
    expect((p.metrics as J).trainingGoalMeters).toBe(40_000_000);
    const ev = await events();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ event_type: "content_saved", version: 2, actor_id: A, reason: "출항일 확정" });
    // R4: 첫 저장은 앱 기본값(새 안내문·ctaLabel)으로 보내므로 두 키도 바뀐 것으로 남는다. 12-14: 소개(hero.lead)도 새 기본값이라 함께 남는다
    expect(ev[0]!.changed_keys).toEqual(["hero.ctaLabel", "hero.departureDate", "hero.lead", "hero.note", "hero.titleLines", "metrics.trainingDailyMeters"]);
    expect((ev[0]!.before as J).hero).toMatchObject({ departureDate: "TBD" });
    const o = await overview(B);
    expect(o).toMatchObject({ version: 2, events: [{ type: "content_saved", byMe: false, reason: "출항일 확정", changedKeys: ["hero.ctaLabel", "hero.departureDate", "hero.lead", "hero.note", "hero.titleLines", "metrics.trainingDailyMeters"] }] });
    expect(typeof o.updatedAt).toBe("string");
    expect((await overview(A)).events).toMatchObject([{ byMe: true }]);
  });

  it("같은 내용 저장은 unchanged, version·감사 그대로", async () => {
    const cur = await pub();
    const { trainingGoalMeters: _g, ...metrics } = cur.metrics as J;
    void _g;
    expect(await save({ hero: cur.hero, metrics }, 2)).toEqual({ changed: false, version: 2 });
    expect(await version()).toBe(2);
    expect(await events()).toHaveLength(1);
  });

  it("version이 다르면 VERSION_CONFLICT, 아무것도 안 바뀜", async () => {
    expect(await errOf(save(input(), 1))).toBe("VERSION_CONFLICT");
    expect(await version()).toBe(2);
  });

  it("null 강조·null 보조 문구 저장, 기본값으로 되돌리기", async () => {
    const c = input();
    c.hero.titleAccent = null;
    c.hero.note = null;
    expect(await save(c, 2)).toMatchObject({ changed: true, version: 3 });
    expect(((await pub()).hero as J).note).toBeNull();
    expect(await save(input(), 3, null, B)).toMatchObject({ changed: true, version: 4 });
    expect(await pub()).toEqual(HOME_CONTENT_DEFAULTS);
    expect(((await events()).at(-1) as J).reason).toBeNull();
  });

  it("검사 실패 코드: 모양·길이·날짜·숫자·강조·사유", async () => {
    const v = await version();
    const cases: [string, (c: J) => void][] = [
      ["INVALID_SHAPE", (c) => { (c.metrics as J).trainingGoalMeters = 1; }],
      ["INVALID_SHAPE", (c) => { (c.hero as J).extra = "x"; }],
      ["INVALID_SHAPE", (c) => { delete (c.hero as J).note; }],
      ["INVALID_SHAPE", (c) => { (c.hero as J).titleLines = []; }],
      ["INVALID_SHAPE", (c) => { (c.hero as J).titleLines = ["a", "b", "c", "d", "e"]; }],
      ["INVALID_SHAPE", (c) => { (c.hero as J).titleLines = ["a", 1]; }],
      ["INVALID_NUMBER", (c) => { (c.metrics as J).trainingDays = "1000"; }],
      ["TOO_LONG", (c) => { (c.hero as J).eyebrow = ""; }],
      ["TOO_LONG", (c) => { (c.hero as J).eyebrow = " 앞 공백"; }],
      ["TOO_LONG", (c) => { (c.hero as J).lead = "줄\n바꿈"; }],
      ["TOO_LONG", (c) => { (c.hero as J).lead = "가".repeat(301); }],
      ["TOO_LONG", (c) => { (c.hero as J).titleLines = ["가".repeat(41)]; }],
      ["TOO_LONG", (c) => { (c.hero as J).note = ""; }],
      ["TOO_LONG", (c) => { (c.metrics as J).title = "가".repeat(81); }],
      ["INVALID_DATE", (c) => { (c.hero as J).departureDate = "2027-02-30"; }],
      ["INVALID_DATE", (c) => { (c.hero as J).departureDate = "tbd"; }],
      ["INVALID_DATE", (c) => { (c.hero as J).departureDate = "1999-01-01"; }],
      ["INVALID_NUMBER", (c) => { (c.metrics as J).trainingDailyMeters = 0; }],
      ["INVALID_NUMBER", (c) => { (c.metrics as J).trainingDailyMeters = 400_001; }],
      ["INVALID_NUMBER", (c) => { (c.metrics as J).journeySegments = 1.5; }],
      ["INVALID_NUMBER", (c) => { (c.metrics as J).trainingDays = 10_001; }],
      ["ACCENT_NOT_FOUND", (c) => { (c.hero as J).titleAccent = "바퀴로"; }],
    ];
    for (const [code, mutate] of cases) {
      const c = input() as unknown as J;
      mutate(c);
      expect([code, await errOf(save(c, v))]).toEqual([code, code]);
    }
    expect(await errOf(save(input(), v, "가".repeat(501)))).toBe("REASON_TOO_LONG");
    expect(await version()).toBe(v);
  });
});

describe("권한·불변", () => {
  it("anon·회원·승인 대기 관리자는 저장·관리 읽기 거절", async () => {
    const v = await version();
    for (const who of [M, P]) {
      expect(await errOf(save(input(), v, null, who))).toBe("FORBIDDEN");
      expect(await errOf(overview(who))).toBe("FORBIDDEN");
    }
    const anonSave = await run(db, "anon", null, "select public.home_content_admin_save('{}'::jsonb, 1, null)");
    expect(anonSave).toMatchObject({ ok: false, code: "42501" });
    const anonOverview = await run(db, "anon", null, "select public.home_content_admin_overview()");
    expect(anonOverview).toMatchObject({ ok: false, code: "42501" });
  });

  it("표 직접 접근 불가(anon·authenticated·service_role), 공개 함수만", async () => {
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      expect((await run(db, role, A, "select * from private.home_content")).ok).toBe(false);
      expect((await run(db, role, A, "select * from private.home_content_events")).ok).toBe(false);
      expect((await run(db, role, A, "select private.home_content_check('{}'::jsonb)")).ok).toBe(false);
    }
    expect((await run(db, "service_role", null, "select public.home_content_public()")).ok).toBe(false);
  });

  it("감사 고치기·지우기·비우기 불가, 내용 표는 한 줄 고정·version +1만", async () => {
    expect((await run(db, null, null, "update private.home_content_events set reason = 'x'")).code).toBe("42501");
    expect((await run(db, null, null, "delete from private.home_content_events")).code).toBe("42501");
    expect((await run(db, null, null, "truncate private.home_content_events")).code).toBe("42501");
    expect((await run(db, null, null, "delete from private.home_content")).code).toBe("42501");
    expect((await run(db, null, null, "insert into private.home_content (singleton, content) select false, content from private.home_content")).ok).toBe(false);
    expect((await run(db, null, null, "update private.home_content set updated_at = now()")).code).toBe("42501");
    expect((await run(db, null, null, "update private.home_content set version = version + 1, content = '{}'::jsonb")).code).toBe("23514");
  });
});
