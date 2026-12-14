/**
 * 홈 콘텐츠 편집(계약 BE-HOME-CONTENT-CONTRACT-20261211-CC-BACKEND-01) — 실제 DB 없는 판정부 시험.
 * 1 기본값 = 지금 홈 글자(project-home.tsx·training-public.ts·home-departure-fact.tsx)와 migration 기본 행
 * 2 양식 해석(줄 나누기·빈 값·km·숫자·문제 칸) · 3 저장 실행(권한·연결·오류·응답 모양)
 * 4 공개 읽기는 실패 없이 기본값으로 대체 · 5 관리자 화면 자료 해석 · 6 RPC 이름·인수 = SQL
 */
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProjectHome } from "@/components/project-home";
import { checkHomeContentInput, HOME_CONTENT_DEFAULTS, HOME_CONTENT_LEGACY_NOTE, parseHomeContent, type HomeContentInput } from "@/lib/content/home-content";
import { JOURNEY_PLAN_KM, JOURNEY_PLAN_SCOPE_LABEL, JOURNEY_SEGMENTS, TRAINING_DAILY_METERS, TRAINING_DAYS, TRAINING_GOAL_METERS } from "@/lib/content/training-public";
import { DEPARTURE_DATE_TBD } from "@/lib/domain/departure-countdown";
import { loadHomeContent, HOME_CONTENT_PUBLIC_RPC } from "@/server/public-feed/home-content-source-core";
import {
  HOME_CONTENT_NOTICE_TEXT,
  HOME_CONTENT_NOTICES,
  HOME_CONTENT_RPC,
  homeContentNoticeOfDbError,
  loadHomeContentAdmin,
  parseHomeContentAdminOverview,
  parseHomeContentForm,
  runHomeContentSave,
  type HomeContentAdminDeps,
} from "@/server/home-content/admin-core";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const SQL = read("supabase/migrations/20261211160000_home_content.sql");
const HOME = read("src/components/project-home.tsx");
const DEPARTURE = read("src/components/home-departure-fact.tsx");

const D = HOME_CONTENT_DEFAULTS;
// 12-14 주인님 확정 홈 문구(DEC-HOME-HERO-COPY-20261214)로 기본값의 제목·소개·출항일이 바뀌었다.
// 운영에 이미 적용된 migration 기본 행은 고치지 않으므로, 그 세 칸은 옛 초기값으로 대조한다(운영 행은 관리자 화면에서 바꾼다).
const SEED_HERO = {
  titleLines: ["지구 한 바퀴,", "페달로 잇는", "mission"],
  lead: "원더풀의 자전거 세계일주 도전 계획. 자전거 한 대로 대륙과 마을을 잇는 길을 준비하고, 그 이야기를 블로그·Threads·Instagram에 남길 계획입니다.",
  departureDate: "TBD",
} as const;
const FULL: Record<string, string> = {
  heroEyebrow: D.hero.eyebrow,
  heroTitleLines: D.hero.titleLines.join("\r\n"),
  heroTitleAccent: D.hero.titleAccent ?? "",
  heroLead: D.hero.lead,
  departureLabel: D.hero.departureLabel,
  departureDate: "2029-03-15",
  heroNote: D.hero.note ?? "",
  metricsEyebrow: D.metrics.eyebrow,
  metricsTitle: D.metrics.title,
  trainingDailyKm: "38.5",
  trainingDays: "1000",
  journeyPlanKm: "31929",
  journeyPlanScopeLabel: D.metrics.journeyPlanScopeLabel,
  journeySegments: "13",
  journeyDaysEstimate: "400",
  expectedVersion: "1",
  reason: "",
};
const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });
const withF = (patch: Record<string, string>) => form({ ...FULL, ...patch });
const defaultsInput = (): HomeContentInput => {
  const { trainingGoalMeters: _g, ...metrics } = D.metrics;
  void _g;
  return { hero: { ...D.hero, titleLines: [...D.hero.titleLines] }, metrics };
};

describe("기본값 = 지금 홈", () => {
  // Front 연결(12-11) 뒤 홈은 이 기본값으로 그린다. 그래서 원문 대조 대신, 기본값으로 그린 홈 HTML이 연결 전 홈 글자(아래 고정 글)와 같은지 본다.
  it("기본값으로 그린 홈 = 연결 전 홈 글자(히어로·출항일·도전 수치)", () => {
    expect(HOME).toContain("content = HOME_CONTENT_DEFAULTS");
    expect(DEPARTURE).toContain("HOME_DEPARTURE_DEFAULT_LABEL = '부산항 출항 예정일'");
    const html = renderToStaticMarkup(createElement(ProjectHome, {}));
    expect(html).toContain('<p class="ds-hero-photo-kicker" lang="en">Wonderful_Odyssey</p>');
    expect(html).toContain('<h1 id="home-title"><span class="ds-hero-photo-line">고희에 떠나는 원더풀 오디세이,</span> <span class="ds-hero-photo-line"><span class="ds-hero-photo-accent">페달</span>로 지구 한 바퀴를 잇다</span></h1>');
    expect(html).toContain('<p class="ds-lead">1,000일의 매일 38.5km 훈련을 거쳐 70세에 시작하는 자전거 세계일주. 지구별여행자 원민철이 두 바퀴로 대륙과 마을을 잇는 400일의 여정을 블로그·<wbr/>Threads·<wbr/>Instagram에 기록합니다.</p>');
    expect(html).toContain('<div><dt>부산항 출항 예정일</dt><dd><time dateTime="2029-03-15">2029년 3월 15일</time></dd></div>');
    expect([...D.hero.lead].some((c) => c === String.fromCharCode(10) || c === String.fromCharCode(13))).toBe(false); // DB 제약: 개행 없이 한 줄
    // R4: 글 목록이 /latest-content로 옮겨져 안내문 기본값이 바뀌었다(Master msg_058ed3ae5818)
    expect(html).toContain('<p class="ds-hero-note">게시가 확인된 글과 채널별 준비 상태는 최신콘텐츠에서 확인할 수 있습니다. 구독·신청 기능은 없습니다.</p>');
    expect(html).toContain('<p class="ds-eyebrow">숫자로 보는 도전</p><h2 id="metrics-title">출항 전에는 훈련으로, 출항 뒤에는 길 위에서</h2>');
    expect(html).toContain('38,500<small aria-hidden="true">km</small>');
    expect(html).toContain("하루 38.5km × 1,000일");
    expect(html).toContain('31,929<small aria-hidden="true">km</small>');
    expect(html).toContain("자전거 구간 계획 합계");
    expect(html).toContain('13<small aria-hidden="true">개</small>');
    expect(html).toContain('<small class="ds-metric-pre">약</small>400<small aria-hidden="true">일</small>');
    expect(D.hero.departureDate).toBe("2029-03-15");
    expect(D.hero.departureDate).not.toBe(DEPARTURE_DATE_TBD);
  });

  it("숫자는 training-public.ts 상수와 같고 목표 = 하루 × 일수", () => {
    expect(D.metrics).toMatchObject({
      trainingDailyMeters: TRAINING_DAILY_METERS,
      trainingDays: TRAINING_DAYS,
      trainingGoalMeters: TRAINING_GOAL_METERS,
      journeyPlanKm: JOURNEY_PLAN_KM,
      journeyPlanScopeLabel: JOURNEY_PLAN_SCOPE_LABEL,
      journeySegments: JOURNEY_SEGMENTS,
    });
    expect(D.metrics.trainingDailyMeters * D.metrics.trainingDays).toBe(D.metrics.trainingGoalMeters);
  });

  it("migration 기본 행에 같은 글이 들어 있고, 기본값 자체가 검사를 통과한다", () => {
    // R4: migration 기본 행의 안내문은 옛 기본값(HOME_CONTENT_LEGACY_NOTE), ctaLabel은 없다 → 읽을 때 올린다(아래 시험)
    for (const s of [D.hero.eyebrow, ...SEED_HERO.titleLines, D.hero.titleAccent!, SEED_HERO.lead, D.hero.departureLabel, HOME_CONTENT_LEGACY_NOTE, D.metrics.eyebrow, D.metrics.title, D.metrics.journeyPlanScopeLabel]) {
      expect(SQL).toContain(`'${s}'`);
    }
    expect(SQL).not.toContain("ctaLabel");
    expect(SQL).toContain(`'departureDate', '${SEED_HERO.departureDate}'`);
    // 옛 초기 제목에도 강조 글(페달)이 있어 운영 기본 행이 그대로여도 강조 검사를 통과한다.
    expect(SEED_HERO.titleLines.some((x) => x.includes(D.hero.titleAccent!))).toBe(true);
    expect(checkHomeContentInput(defaultsInput())).toBeNull();
    expect(Object.isFrozen(D) && Object.isFrozen(D.hero) && Object.isFrozen(D.hero.titleLines)).toBe(true);
  });

  it("R4 옛 저장 자료 올리기: ctaLabel 없으면 기본값, 옛 기본 안내문만 새 문구로, 고친 안내문·null·ctaLabel은 그대로", () => {
    const pub = (hero: Record<string, unknown>) => ({ hero, metrics: { ...D.metrics } });
    const oldHero: Record<string, unknown> = { ...D.hero, note: HOME_CONTENT_LEGACY_NOTE };
    delete oldHero.ctaLabel;
    expect(parseHomeContent(pub(oldHero))).toEqual({ ...D, hero: { ...D.hero } });
    expect(parseHomeContent(pub({ ...oldHero, note: "직접 쓴 안내" }))!.hero).toMatchObject({ note: "직접 쓴 안내", ctaLabel: "최신콘텐츠 보기" });
    expect(parseHomeContent(pub({ ...oldHero, note: null }))!.hero.note).toBeNull();
    expect(parseHomeContent(pub({ ...oldHero, note: HOME_CONTENT_LEGACY_NOTE + " " }))).toBeNull(); // 다듬지 않는다(앞뒤 공백은 검사가 막음)
    expect(parseHomeContent(pub({ ...D.hero, ctaLabel: "새 글 모아 보기" }))!.hero.ctaLabel).toBe("새 글 모아 보기");
    for (const bad of [null, "", " 보기", "가".repeat(31), 3]) expect(parseHomeContent(pub({ ...D.hero, ctaLabel: bad })), String(bad)).toBeNull();
    expect(parseHomeContent(pub({ ...D.hero, ctaLabel: "가".repeat(30) }))).not.toBeNull();
    expect(checkHomeContentInput({ hero: oldHero, metrics: defaultsInput().metrics } as unknown as HomeContentInput)).toBe("invalid_shape"); // 저장은 늘 8개 키
  });

  it("R4 양식: heroCtaLabel 칸이 있으면 그 값(빈 값이면 too_long·문제 칸 heroCtaLabel), 칸이 없으면 기본값", () => {
    const withCta = (v: string) => form({ ...FULL, heroCtaLabel: v });
    const ok = parseHomeContentForm(withCta("  새 글 모아 보기 "));
    expect(ok.ok && ok.params.p_content.hero.ctaLabel).toBe("새 글 모아 보기");
    expect(parseHomeContentForm(withCta(""))).toEqual({ ok: false, notice: "too_long", fields: ["heroCtaLabel"] });
    expect(parseHomeContentForm(withCta("가".repeat(31)))).toEqual({ ok: false, notice: "too_long", fields: ["heroCtaLabel"] });
    const none = parseHomeContentForm(form(FULL));
    expect(none.ok && none.params.p_content.hero.ctaLabel).toBe("최신콘텐츠 보기");
  });
});

describe("양식 해석", () => {
  it("기본값 그대로 낸 양식 → 기본값 저장 모양(줄 CRLF 나누기·출항일 2029-03-15·km 38.5), 빈 출항일은 TBD", () => {
    const r = parseHomeContentForm(form(FULL));
    expect(r).toEqual({ ok: true, params: { p_content: defaultsInput(), p_expected_version: 1, p_reason: null } });
    const tbd = parseHomeContentForm(withF({ departureDate: "" }));
    expect(tbd.ok && tbd.params.p_content.hero.departureDate).toBe(DEPARTURE_DATE_TBD);
  });

  it("빈 줄·앞뒤 공백 줄 정리, 빈 강조·빈 보조 문구는 null, 날짜·사유 그대로", () => {
    const r = parseHomeContentForm(withF({ heroTitleLines: "\n  첫 줄  \n\n둘째 줄\n", heroTitleAccent: " ", heroNote: "", departureDate: "2028-03-01", reason: " 확정 " }));
    expect(r.ok && r.params.p_content.hero).toMatchObject({ titleLines: ["첫 줄", "둘째 줄"], titleAccent: null, note: null, departureDate: "2028-03-01" });
    expect(r.ok && r.params.p_reason).toBe("확정");
  });

  it("문제 칸과 안내 코드", () => {
    const cases: [Record<string, string>, string, string[]][] = [
      [{ expectedVersion: "" }, "invalid", ["expectedVersion"]],
      [{ expectedVersion: "0" }, "invalid", ["expectedVersion"]],
      [{ reason: "가".repeat(501) }, "reason_too_long", ["reason"]],
      [{ heroTitleLines: "\n \n" }, "too_long", ["heroTitleLines"]],
      [{ heroTitleLines: "1\n2\n3\n4\n5" }, "too_long", ["heroTitleLines"]],
      [{ trainingDailyKm: "38.5555" }, "invalid_number", ["trainingDailyKm"]],
      [{ trainingDailyKm: "0" }, "invalid_number", ["trainingDailyKm"]],
      [{ trainingDays: "1,000", journeySegments: "1.5" }, "invalid_number", ["trainingDays", "journeySegments"]],
      [{ journeyPlanKm: "0" }, "invalid_number", []],
      [{ trainingDays: "10001" }, "invalid_number", []],
      [{ heroEyebrow: "" }, "too_long", ["heroEyebrow"]],
      [{ heroLead: "가".repeat(301) }, "too_long", ["heroLead"]],
      [{ metricsTitle: "가".repeat(81), journeyPlanScopeLabel: "가".repeat(21) }, "too_long", ["metricsTitle", "journeyPlanScopeLabel"]],
      [{ departureDate: "2027-02-30" }, "invalid_date", ["departureDate"]],
      [{ heroTitleAccent: "없는 글" }, "accent_not_found", ["heroTitleAccent"]],
    ];
    for (const [patch, notice, fields] of cases) {
      expect([patch, parseHomeContentForm(withF(patch))]).toEqual([patch, { ok: false, notice, fields }]);
    }
  });
});

describe("저장 실행", () => {
  const params = (parseHomeContentForm(form(FULL)) as { ok: true; params: Record<string, unknown> }).params;
  const deps = (over: Partial<HomeContentAdminDeps> & { rpc?: (fn: string, p?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> } = {}): HomeContentAdminDeps & { calls: unknown[] } => {
    const calls: unknown[] = [];
    return {
      calls,
      resolveAdmin: over.resolveAdmin ?? (async () => ({ ok: true })),
      getClient: over.getClient ?? (async () => ({ rpc: (fn: string, p?: Record<string, unknown>) => { calls.push([fn, p]); return (over.rpc ?? (async () => ({ data: { changed: true, version: 2 }, error: null })))(fn, p); } })),
    };
  };
  const ok = parseHomeContentForm(form(FULL));

  it("성공: RPC 한 번, 이름·인수 그대로", async () => {
    const d = deps();
    expect(await runHomeContentSave(d, ok)).toEqual({ status: "ok", changed: true, version: 2 });
    expect(d.calls).toEqual([[HOME_CONTENT_RPC.save, params]]);
  });

  it("양식 실패·권한 없음·연결 없음은 RPC를 부르지 않는다", async () => {
    const d1 = deps();
    expect(await runHomeContentSave(d1, parseHomeContentForm(withF({ expectedVersion: "" })))).toMatchObject({ status: "failed", notice: "invalid" });
    const d2 = deps({ resolveAdmin: async () => ({ ok: false, reason: "denied" }) });
    expect(await runHomeContentSave(d2, ok)).toMatchObject({ status: "failed", notice: "denied" });
    const d3 = deps({ getClient: async () => null });
    expect(await runHomeContentSave(d3, ok)).toMatchObject({ status: "failed", notice: "not_ready" });
    expect([...d1.calls, ...d2.calls, ...d3.calls]).toEqual([]);
  });

  it("DB 오류 코드 → 안내, 예외·이상한 응답 → uncertain", async () => {
    const err = (message: string, code?: string) => deps({ rpc: async () => ({ data: null, error: { message, code } }) });
    expect(await runHomeContentSave(err("VERSION_CONFLICT", "40001"), ok)).toMatchObject({ notice: "version_conflict" });
    expect(await runHomeContentSave(err("ACCENT_NOT_FOUND"), ok)).toMatchObject({ notice: "accent_not_found" });
    expect(await runHomeContentSave(err("permission denied for function", "42501"), ok)).toMatchObject({ notice: "denied" });
    expect(await runHomeContentSave(err("뭔가 다른 오류"), ok)).toMatchObject({ notice: "uncertain" });
    expect(await runHomeContentSave(deps({ rpc: async () => { throw new Error("망 끊김"); } }), ok)).toMatchObject({ notice: "uncertain" });
    for (const data of [null, {}, { changed: "yes", version: 2 }, { changed: true }, { changed: true, version: 0 }]) {
      expect(await runHomeContentSave(deps({ rpc: async () => ({ data, error: null }) }), ok)).toMatchObject({ status: "failed", notice: "uncertain" });
    }
  });

  it("안내 코드마다 쉬운 말이 있고, SQL 오류 코드가 모두 안내로 이어진다", () => {
    expect(Object.keys(HOME_CONTENT_NOTICE_TEXT).sort()).toEqual([...HOME_CONTENT_NOTICES].sort());
    const codes = new Set([...SQL.matchAll(/home_content_fail\('([A-Z_]+)'/g)].map((m) => m[1]!));
    for (const t of SQL.matchAll(/return '([A-Z_]+)';/g)) codes.add(t[1]!);
    expect([...codes].sort()).toEqual(["ACCENT_NOT_FOUND", "FORBIDDEN", "INVALID_DATE", "INVALID_NUMBER", "INVALID_SHAPE", "REASON_TOO_LONG", "TOO_LONG", "VERSION_CONFLICT"]);
    for (const c of codes) expect([c, homeContentNoticeOfDbError({ message: c })]).not.toEqual([c, "uncertain"]);
  });
});

describe("공개 읽기", () => {
  const client = (r: { data: unknown; error: unknown } | (() => never)) => () => ({ rpc: async (fn: string) => { expect(fn).toBe(HOME_CONTENT_PUBLIC_RPC); return typeof r === "function" ? r() : r; } });
  const changed = () => ({ ...D, hero: { ...D.hero, departureDate: "2028-03-01" } });

  it("정상 값은 그대로(키 새로 골라 담음)", async () => {
    expect(await loadHomeContent(client({ data: changed(), error: null }))).toEqual(changed());
  });

  it("연결 없음·오류·예외·모양 오류·목표 불일치는 기본값", async () => {
    expect(await loadHomeContent(() => null)).toBe(D);
    expect(await loadHomeContent(client({ data: null, error: { message: "x" } }))).toBe(D);
    expect(await loadHomeContent(client(() => { throw new Error("x"); }))).toBe(D);
    expect(await loadHomeContent(() => { throw new Error("설정"); })).toBe(D);
    expect(await loadHomeContent(client({ data: { ...D, extra: 1 }, error: null }))).toEqual(D); // 최상위 모르는 키는 버림
    for (const data of [null, {}, { ...D, hero: { ...D.hero, extra: 1 } }, { hero: D.hero, metrics: { ...D.metrics, trainingGoalMeters: 1 } }, { hero: { ...D.hero, lead: "" }, metrics: D.metrics }]) {
      expect(await loadHomeContent(client({ data, error: null }))).toBe(D);
    }
  });

  it("parseHomeContent는 결과를 새로 만든다(기본값 객체를 돌려주지 않음)", () => {
    const p = parseHomeContent(JSON.parse(JSON.stringify(D)))!;
    expect(p).toEqual(D);
    expect(p).not.toBe(D);
  });
});

describe("관리자 화면 자료", () => {
  const raw = { content: D, version: 3, updatedAt: "2026-12-11T04:00:00.000Z", events: [{ type: "content_saved", at: "2026-12-11T04:00:00.000Z", byMe: true, reason: null, changedKeys: ["hero.lead"] }] };

  it("정상 응답 → 내용·기본값·version·이력", () => {
    expect(parseHomeContentAdminOverview(raw)).toEqual({ ...raw, defaults: D });
    expect(parseHomeContentAdminOverview({ ...raw, updatedAt: null, events: [] })).toMatchObject({ updatedAt: null, events: [] });
  });

  it("모양이 틀리면 null", () => {
    for (const bad of [null, { ...raw, version: 0 }, { ...raw, content: {} }, { ...raw, updatedAt: "어제" }, { ...raw, events: [{ ...raw.events[0], changedKeys: ["x"] }] }, { ...raw, events: [{ ...raw.events[0], type: "other" }] }]) {
      expect(parseHomeContentAdminOverview(bad)).toBeNull();
    }
  });

  it("읽기: 권한·연결·오류 상태", async () => {
    const mk = (rpc: () => Promise<{ data: unknown; error: unknown }>, admin: HomeContentAdminDeps["resolveAdmin"] = async () => ({ ok: true })): HomeContentAdminDeps => ({ resolveAdmin: admin, getClient: async () => ({ rpc }) });
    expect(await loadHomeContentAdmin(mk(async () => ({ data: raw, error: null })))).toMatchObject({ status: "ok" });
    expect(await loadHomeContentAdmin(mk(async () => ({ data: raw, error: null }), async () => ({ ok: false, reason: "not_ready" })))).toEqual({ status: "not_ready" });
    expect(await loadHomeContentAdmin(mk(async () => ({ data: null, error: { message: "FORBIDDEN" } })))).toEqual({ status: "denied" });
    expect(await loadHomeContentAdmin(mk(async () => ({ data: {}, error: null })))).toEqual({ status: "error" });
    expect(await loadHomeContentAdmin({ resolveAdmin: async () => ({ ok: true }), getClient: async () => null })).toEqual({ status: "not_ready" });
  });
});

describe("RPC 이름·인수 = SQL", () => {
  const sqlParams = (fn: string) => {
    const m = new RegExp(`create or replace function public\\.${fn}\\(([^)]*)\\)`, "i").exec(SQL.replace(/\s+/g, " "));
    if (!m) throw new Error(`없음 ${fn}`);
    return (m[1] ?? "").split(",").map((p) => p.trim().split(" ")[0] ?? "").filter(Boolean);
  };
  it("저장 인수 이름과 양식 해석 결과 키가 같다, overview·공개 함수는 인수 없음", () => {
    const r = parseHomeContentForm(form(FULL)) as { ok: true; params: Record<string, unknown> };
    expect(sqlParams(HOME_CONTENT_RPC.save)).toEqual(Object.keys(r.params));
    expect(sqlParams(HOME_CONTENT_RPC.overview)).toEqual([]);
    expect(sqlParams(HOME_CONTENT_PUBLIC_RPC)).toEqual([]);
    expect(SQL).toContain(`grant execute on function public.${HOME_CONTENT_PUBLIC_RPC}() to anon, authenticated;`);
  });
});
