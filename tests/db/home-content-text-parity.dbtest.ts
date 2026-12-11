/**
 * 홈 콘텐츠 R2 — 앱(JS)과 DB(SQL) 글 검사 일치(독립 검수 msg_865f87a19512: btrim·trim 차이로 DB 저장 성공 뒤 공개 기본값 대체·관리자 읽기 오류).
 * 1 같은 글자 목록: SQL 원문의 두 정규식 글자 목록 = home-content.ts의 HOME_TEXT_FORBIDDEN_CLASS·HOME_TEXT_EDGE_WS_CLASS
 * 2 판정 일치: NBSP·전각 공백·BOM·줄 구분(U+2028·U+2029)·NEL·DEL·탭·줄바꿈·폭 없는 공백·한글을 앞·뒤·가운데·단독에 넣어
 *   private.home_content_check와 checkHomeContentInput 결과가 칸마다 같다
 * 3 왕복: DB가 받아 저장한 값은 공개 읽기(loadHomeContent)·관리자 읽기(parseHomeContentAdminOverview)가 그대로 받는다(기본값 대체 없음)
 * 4 양식 정리: 앞뒤 NBSP·전각 공백·BOM은 걷어 내고 저장되며, 제목 줄은 U+2028·U+2029로도 나뉜다. 가운데 금지 글자는 양식이 막는다
 * 시험 글자는 모두 String.fromCodePoint로 만든다(파일에 숨은 글자를 두지 않는다).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";
import {
  checkHomeContentInput,
  HOME_CONTENT_DEFAULTS,
  HOME_TEXT_EDGE_WS_CLASS,
  HOME_TEXT_FORBIDDEN_CLASS,
  homeTextOk,
  normalizeHomeFormText,
  parseHomeContent,
  type HomeContentInput,
} from "../../src/lib/content/home-content";
import { loadHomeContent } from "../../src/server/public-feed/home-content-source-core";
import { parseHomeContentAdminOverview, parseHomeContentForm } from "../../src/server/home-content/admin-core";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SQL = readFileSync(join(ROOT, "supabase", "migrations", "20261211160000_home_content.sql"), "utf8");
const A = "00000000-0000-4000-8000-0000000083a1";
type J = Record<string, unknown>;
let db: Db;
const ch = (n: number) => String.fromCodePoint(n);
const HAN = "가나";

/** 시험 글자: [이름, 코드포인트] */
const CHARS: [string, number][] = [
  ["공백", 0x20], ["탭", 0x09], ["줄바꿈", 0x0a], ["CR", 0x0d], ["NBSP", 0xa0], ["U+1680", 0x1680], ["U+2000", 0x2000], ["U+200A", 0x200a],
  ["줄 구분", 0x2028], ["문단 구분", 0x2029], ["U+202F", 0x202f], ["U+205F", 0x205f], ["전각 공백", 0x3000], ["BOM", 0xfeff],
  ["NEL", 0x85], ["DEL", 0x7f], ["U+001F", 0x1f], ["폭 없는 공백", 0x200b], ["한글", 0xac00], ["영문", 0x41],
];
const PLACES: [string, (c: string) => string][] = [
  ["앞", (c) => c + HAN], ["뒤", (c) => HAN + c], ["가운데", (c) => "가" + c + "나"], ["단독", (c) => c],
];

function input(): HomeContentInput {
  const { trainingGoalMeters: _g, ...metrics } = HOME_CONTENT_DEFAULTS.metrics;
  void _g;
  return { hero: { ...HOME_CONTENT_DEFAULTS.hero, titleLines: [...HOME_CONTENT_DEFAULTS.hero.titleLines] }, metrics };
}
const dbCheck = async (c: unknown) => ((await run(db, null, null, "select private.home_content_check($1::jsonb) e", [JSON.stringify(c)])).rows[0] as J).e as string | null;
const jsCheck = (c: unknown) => {
  const e = checkHomeContentInput(c);
  return e === null ? null : e.toUpperCase();
};
async function asAdmin(sql: string, params: unknown[] = []): Promise<J> {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [A]);
    await db.exec("set local role authenticated");
    const r = await db.query(`select ${sql} r`, params);
    await db.exec("commit");
    return (r.rows[0] as J).r as J;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const version = async () => Number(((await run(db, null, null, "select version from private.home_content")).rows[0] as J).version);
const pub = async () => (await run(db, "anon", null, "select public.home_content_public() s")).rows[0]?.s;

beforeAll(async () => {
  db = await freshDb();
  await exec(db, `insert into auth.users (id, email_confirmed_at) values ('${A}', now());
    update public.profiles set approval_status = 'approved' where id = '${A}';
    insert into public.role_assignments (user_id, role) values ('${A}', 'admin');`);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("같은 글자 목록", () => {
  it("SQL 두 정규식 = 앱 상수(금지 목록의 U+0000은 PostgreSQL 글에 올 수 없어 SQL은 U+0001부터)", () => {
    const B = String.fromCharCode(92);
    const forbiddenSql = HOME_TEXT_FORBIDDEN_CLASS.replace(B + "u0000", B + "u0001");
    expect(SQL).toContain(`!~ '[${forbiddenSql}]'`);
    expect(SQL).toContain(`!~ '^[${HOME_TEXT_EDGE_WS_CLASS}]|[${HOME_TEXT_EDGE_WS_CLASS}]$'`);
    const code = SQL.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
    expect(code).not.toMatch(/btrim\(p #>>|\[\[:cntrl:\]\]/);
    // 파일에 숨은 글자가 없다(표기로만 적음)
    for (const n of [0xa0, 0x2028, 0x2029, 0x3000, 0xfeff]) expect(SQL.includes(ch(n)), n.toString(16)).toBe(false);
  });
});

describe("판정 일치(DB = 앱)", () => {
  it("글자 20종 × 자리 4곳 × 칸 3곳(eyebrow·제목 줄·보조 문구)", async () => {
    const rows: string[] = [];
    let dbOk = 0;
    for (const [name, cp] of CHARS) {
      for (const [place, make] of PLACES) {
        const text = make(ch(cp));
        for (const field of ["eyebrow", "titleLine", "note"] as const) {
          const c = input();
          if (field === "eyebrow") c.hero.eyebrow = text;
          if (field === "titleLine") c.hero.titleLines = [text, ...c.hero.titleLines.slice(1)];
          if (field === "note") c.hero.note = text;
          if (field === "titleLine" && c.hero.titleAccent !== null && !c.hero.titleLines.some((l) => l.includes(c.hero.titleAccent!))) c.hero.titleAccent = null;
          const d = await dbCheck(c);
          const j = jsCheck(c);
          if (d === null) dbOk++;
          rows.push(`${name}/${place}/${field} DB=${d} 앱=${j}`);
          expect(`${name}/${place}/${field} ${j}`).toBe(`${name}/${place}/${field} ${d}`);
        }
      }
    }
    // 받아 주는 경우가 실제로 있다(한글·영문·폭 없는 공백 어디든, NBSP·전각 공백 등은 가운데만)
    expect(dbOk).toBeGreaterThan(20);
    expect(rows.find((r) => r.startsWith("NBSP/가운데/eyebrow"))).toContain("DB=null");
    expect(rows.find((r) => r.startsWith("NBSP/앞/eyebrow"))).toContain("DB=TOO_LONG");
    expect(rows.find((r) => r.startsWith("BOM/가운데/eyebrow"))).toContain("DB=TOO_LONG");
    expect(rows.find((r) => r.startsWith("줄 구분/가운데/note"))).toContain("DB=TOO_LONG");
  });
});

describe("왕복: DB가 받은 값은 앱 읽기도 받는다", () => {
  it("가운데 NBSP·전각 공백, 앞 폭 없는 공백, 한글 — 저장 뒤 공개·관리자 읽기가 기본값 대체 없이 같은 값", async () => {
    const c = input();
    c.hero.eyebrow = "가" + ch(0xa0) + "나";
    c.hero.lead = "소개" + ch(0x3000) + "문장";
    c.hero.note = ch(0x200b) + "보조";
    c.metrics.title = "도전" + ch(0x202f) + "제목";
    expect(await dbCheck(c)).toBeNull();
    expect(jsCheck(c)).toBeNull();
    expect(await asAdmin("public.home_content_admin_save($1::jsonb, $2, null)", [JSON.stringify(c), await version()])).toMatchObject({ changed: true });

    const p = await pub();
    const parsed = parseHomeContent(p);
    expect(parsed).not.toBeNull();
    expect(parsed!.hero).toMatchObject({ eyebrow: c.hero.eyebrow, lead: c.hero.lead, note: c.hero.note });
    const loaded = await loadHomeContent(() => ({ rpc: async () => ({ data: p, error: null }) }));
    expect(loaded).not.toBe(HOME_CONTENT_DEFAULTS);
    expect(loaded).toEqual(parsed);
    const o = parseHomeContentAdminOverview(await asAdmin("public.home_content_admin_overview()"));
    expect(o).not.toBeNull();
    expect(o!.content).toEqual(parsed);
  });

  it("앞뒤 NBSP·전각 공백·BOM·줄 구분 저장은 DB도 거절(TOO_LONG), 공개값은 그대로", async () => {
    const before = await pub();
    for (const cp of [0xa0, 0x3000, 0xfeff, 0x2028, 0x2029, 0x1680, 0x205f]) {
      for (const make of [(x: string) => x + "글", (x: string) => "글" + x]) {
        const c = input();
        c.hero.lead = make(ch(cp));
        let err = "OK";
        try {
          await asAdmin("public.home_content_admin_save($1::jsonb, $2, null)", [JSON.stringify(c), await version()]);
        } catch (e) {
          err = String((e as Error).message).split(/[:\s]/)[0]!;
        }
        expect([cp.toString(16), err]).toEqual([cp.toString(16), "TOO_LONG"]);
      }
    }
    expect(await pub()).toEqual(before);
  });
});

describe("양식 정리와 저장 값 검사는 다르다", () => {
  const D = HOME_CONTENT_DEFAULTS;
  const base = (v: number): Record<string, string> => ({
    heroEyebrow: D.hero.eyebrow, heroTitleLines: D.hero.titleLines.join("\n"), heroTitleAccent: D.hero.titleAccent ?? "", heroLead: D.hero.lead,
    departureLabel: D.hero.departureLabel, departureDate: "", heroNote: D.hero.note ?? "", metricsEyebrow: D.metrics.eyebrow, metricsTitle: D.metrics.title,
    trainingDailyKm: "38.5", trainingDays: "1000", journeyPlanKm: "31929", journeyPlanScopeLabel: D.metrics.journeyPlanScopeLabel,
    journeySegments: "13", journeyDaysEstimate: "400", expectedVersion: String(v), reason: "",
  });
  const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });

  it("앞뒤 NBSP·전각 공백·BOM은 양식이 걷어 내고, 제목 줄은 U+2028·U+2029로도 나뉜 뒤 DB 저장 성공", async () => {
    const v = await version();
    const pad = ch(0xa0) + ch(0x3000) + ch(0xfeff);
    const r = parseHomeContentForm(form({
      ...base(v),
      heroEyebrow: pad + "머리말" + pad,
      heroTitleLines: "첫 줄" + ch(0x2028) + pad + "페달로 잇는" + ch(0x2029) + "셋째" + ch(0xa0),
      heroNote: pad,
      reason: pad + "사유" + pad,
    }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.params.p_content.hero).toMatchObject({ eyebrow: "머리말", titleLines: ["첫 줄", "페달로 잇는", "셋째"], note: null });
    expect(r.params.p_reason).toBe("사유");
    expect(jsCheck(r.params.p_content)).toBeNull();
    expect(await dbCheck(r.params.p_content)).toBeNull();
    expect(await asAdmin("public.home_content_admin_save($1::jsonb, $2, $3)", [JSON.stringify(r.params.p_content), v, r.params.p_reason])).toMatchObject({ changed: true });
    expect(parseHomeContent(await pub())!.hero.eyebrow).toBe("머리말");
  });

  it("가운데 금지 글자(BOM·줄 구분·DEL)는 양식이 too_long으로 막고 문제 칸을 알려 준다", async () => {
    const v = await version();
    for (const cp of [0xfeff, 0x2028, 0x7f, 0x85]) {
      const r = parseHomeContentForm(form({ ...base(v), heroLead: "소개" + ch(cp) + "문장" }));
      expect([cp.toString(16), r]).toEqual([cp.toString(16), { ok: false, notice: "too_long", fields: ["heroLead"] }]);
    }
  });

  it("정리 함수는 앞뒤만 걷고 가운데는 그대로, 검사 함수는 다듬지 않는다", () => {
    expect(normalizeHomeFormText(ch(0x3000) + "가" + ch(0xa0) + "나" + ch(0xfeff))).toBe("가" + ch(0xa0) + "나");
    expect(normalizeHomeFormText(null)).toBe("");
    expect(homeTextOk("가" + ch(0xa0), 10)).toBe(false);
    expect(homeTextOk("가" + ch(0xa0) + "나", 10)).toBe(true);
    expect(homeTextOk(ch(0x200b) + "가", 10)).toBe(true);
  });
});
