/**
 * FRONT-STRAVA-ADMIN(Claude-master msg_04390f077109): 훈련 관리자 화면 Strava 구역 시험.
 * 근거: Design DESIGN-STRAVA-ADMIN-PROTO-20261209(3·4·6·7절), Backend BE-STRAVA-ADMIN-IMPL(loadAdminView·status·overview 모양).
 * 합성 값만 쓴다(실제 Strava 기록·키 아님).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KEY_ISSUE_URL, KEY_SECTIONS } from "@/app/admin/distribution/connections/api-key-model";
import { StravaPanel, STRAVA_CONNECT_IMG, STRAVA_POWERED_IMG } from "@/app/admin/training/_view/strava-panel";
import {
  dayLabel, durationText, kmText, parseOverview, shortDateTime, speedText, STRAVA_RESULT_NOTICES, stravaPanelModel, stravaResultNotice, type StravaPanelModel,
} from "@/app/admin/training/_view/strava-labels";
import { TrainingAdminView } from "@/app/admin/training/_view/training-admin-view";
import type { TrainingAdminOverview, TrainingFormState } from "@/app/admin/training/_view/labels";
import type { AdminView } from "@/server/strava/core";
import { STRAVA_RESULTS } from "@/server/strava/http";

const NOW = Date.parse("2026-12-09T00:00:00.000Z"); // KST 12-09 09:00
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const act = (id: string, date: string, m: number, manual: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  activity_id: id, date_local: date, sport_type: "Ride", distance_m: m, moving_time_s: 4702, elevation_gain_m: 312.4,
  manual, strava_url: `https://www.strava.com/activities/${id}`, ...over,
});
const OVERVIEW = {
  ok: true, state: "connected",
  summary: { days: 7, ride_km: 141.3, ride_count: 6, last_received_at: "2026-12-08T23:42:00Z", missing_days: ["2026-12-06"] },
  items: [
    act("101", "2026-12-09", 27_400, { state: "same", meters: 27_400, diff_m: 0 }),
    act("102", "2026-12-08", 38_600, { state: "same", meters: 52_600, diff_m: 0 }),
    act("103", "2026-12-08", 14_000, { state: "same", meters: 52_600, diff_m: 0 }, { sport_type: "GravelRide", moving_time_s: 2885 }),
    act("104", "2026-12-06", 20_000, { state: "missing", meters: null, diff_m: null }, { sport_type: "VirtualRide", elevation_gain_m: 0 }),
    act("105", "2026-12-05", 16_200, { state: "rest", meters: null, diff_m: null }, { sport_type: "EBikeRide" }),
    act("106", "2026-12-04", 25_100, { state: "diff", meters: 25_000, diff_m: 100 }, { strava_url: "https://evil.example/activities/106" }),
  ],
};
const ok = (over: Partial<Extract<AdminView, { status: "ok" }>> = {}): AdminView => ({
  status: "ok", keysReady: true, storageReady: true, overview: OVERVIEW, sync: null,
  connection: { ok: true, state: "connected", connected_at: "2026-12-08T23:10:00Z", last_sync_at: "2026-12-08T23:42:00Z", rate_limited_until: null, next_fetch_at: null },
  ...over,
});
const conn = (state: string, extra: Record<string, unknown> = {}) => ({ ok: true, state, connected_at: "2026-12-08T23:10:00Z", last_sync_at: "2026-12-08T23:42:00Z", rate_limited_until: null, next_fetch_at: null, ...extra });
const panel = (m: StravaPanelModel) => renderToStaticMarkup(createElement(StravaPanel, { model: m }));
const view = (v: AdminView) => panel(stravaPanelModel(v, NOW));
const forms = (h: string) => h.match(/<form[\s\S]*?<\/form>/g) ?? [];

describe("값 글", () => {
  it("km·날짜·시간 글", () => {
    expect([27_400, 14_000, 20_049, 25_150, 0].map(kmText)).toEqual(["27.4km", "14km", "20km", "25.2km", "0km"]);
    expect(dayLabel("2026-12-09")).toBe("12. 9. (수)");
    expect(dayLabel("2026-12-06")).toBe("12. 6. (일)");
    expect(shortDateTime("2026-12-08T23:42:00Z")).toBe("12. 9. 08:42"); // KST
    expect(durationText(4702)).toBe("1:18:22");
    expect(durationText(2700)).toBe("0:45:00");
  });
  it("활동은 날짜별로 묶고, 공개 기록 비교는 그날 첫 줄 값 한 번", () => {
    const d = parseOverview(OVERVIEW)!;
    expect(d.days.map((x) => [x.date, x.manual, x.activities.length])).toEqual([
      ["2026-12-09", "same", 1], ["2026-12-08", "same", 2], ["2026-12-06", "missing", 1], ["2026-12-05", "rest", 1], ["2026-12-04", "diff", 1],
    ]);
    expect(d.days[1]?.manualKm).toBe("52.6km");
    expect(d.days[4]?.diffKm).toBe("0.1km");
    expect(d.summary).toEqual({
      days: 7, rideKm: "141.3km", rideCount: 6, lastReceived: "12. 9. 08:42", missingCount: 1, missingText: "1일 (12. 6.)",
      // A안 파생값: 시간 4702×5+2885초, 고도 312×5+0m, 평균 141.3km÷시간, 목표 38.5km×7일
      rideKmValue: "141.3", movingTime: "7:19:55", elevation: "1,560m", avgSpeed: "19.3km/h", rideDays: 5,
      goalKm: "269.5km", goalPercent: "52.4%", goalBar: 52.4, missingDates: "12. 6.",
    });
    expect(d.days[1]?.totalKm).toBe("52.6km");
    expect(d.days[1]?.activities.map((a) => a.speed)).toEqual(["29.6km/h", "17.5km/h"]);
  });
  it("A안 7일 리듬: 오늘(KST) 포함 7칸, 활동 없는 날도 칸(없음), 막대는 가장 긴 날·하루 목표 중 큰 값의 1.15배 기준", () => {
    const r = parseOverview(OVERVIEW, NOW)!.rhythm;
    expect(r.days.map((x) => [x.label, x.km])).toEqual([
      ["12. 3.", null], ["12. 4.", "25.1"], ["12. 5.", "16.2"], ["12. 6.", "20"], ["12. 7.", null], ["12. 8.", "52.6"], ["12. 9.", "27.4"],
    ]);
    // 가장 긴 날 52.6km → 52.6×1.15 = 60.49km가 100%
    expect(r.days[5]?.percent).toBe(87);
    expect(r.goalPercent).toBe(63.6);
    expect(r.goalKm).toBe("38.5km");
    // 목표보다 짧은 주는 하루 목표×1.15가 100%
    const small = parseOverview({ ...OVERVIEW, items: [OVERVIEW.items[0]] }, NOW)!.rhythm;
    expect(small.goalPercent).toBe(87);
    // 목표를 넘으면 막대는 100%에서 멈추고 글은 실제 비율
    const big = parseOverview({
      ...OVERVIEW,
      summary: { ...OVERVIEW.summary, ride_km: 300, ride_count: 1 },
      items: [act("107", "2026-12-09", 300_000, { state: "missing" })],
    }, NOW)!.summary!;
    expect([big.goalPercent, big.goalBar]).toEqual(["111.3%", 100]);
    expect(speedText(1000, 0)).toBeNull();
  });
  it("리듬에서 0m 활동이 있는 날과 활동이 없는 날을 구분한다", () => {
    const data = parseOverview({
      ...OVERVIEW,
      summary: { ...OVERVIEW.summary, ride_km: 0, ride_count: 1 },
      items: [act("107", "2026-12-09", 0, { state: "missing" })],
    }, NOW)!;
    expect(data.rhythm.days.slice(-2).map(({ km, percent }) => [km, percent])).toEqual([[null, 0], ["0", 0]]);
  });
  it("주간 목표 달성률은 반올림하기 전 거리로 계산한다", () => {
    const data = parseOverview({
      ...OVERVIEW,
      summary: { ...OVERVIEW.summary, ride_km: 269.4, ride_count: 1 },
      items: [act("107", "2026-12-09", 269_364, { state: "missing" })],
    }, NOW)!;
    expect(data.summary).toMatchObject({ rideKm: "269.4km", goalPercent: "99.9%", goalBar: 99.9 });
  });
  it("Strava 원본 링크는 고정 주소 www.strava.com/activities/숫자만", () => {
    const d = parseOverview(OVERVIEW)!;
    expect(d.days[0]?.activities[0]?.url).toBe("https://www.strava.com/activities/101");
    expect(d.days[4]?.activities[0]?.url).toBeNull();
  });
  it("overview가 없거나 ok가 아니면 null(오류 안내)", () => {
    expect(parseOverview(null)).toBeNull();
    expect(parseOverview({ ok: false, code: "FORBIDDEN" })).toBeNull();
  });
});

describe("판정 순서 storageReady → keysReady → state", () => {
  it("읽기 실패·거절은 error", () => {
    expect(stravaPanelModel({ status: "error" }, NOW).kind).toBe("error");
    expect(stravaPanelModel({ status: "denied" }, NOW).kind).toBe("error");
  });
  it("storageReady=false가 먼저(서버가 not_connected·connected를 줘도)", () => {
    expect(stravaPanelModel(ok({ storageReady: false, connection: { state: "not_connected" }, overview: null }), NOW).kind).toBe("storage_not_ready");
    expect(stravaPanelModel(ok({ storageReady: false, keysReady: false }), NOW).kind).toBe("storage_not_ready");
  });
  it("키 없음: 연결 전이면 keys_missing, 본인 연결이면 connected_no_keys", () => {
    expect(stravaPanelModel(ok({ keysReady: false, connection: { state: "not_connected" }, overview: null }), NOW).kind).toBe("keys_missing");
    for (const s of ["connected", "limited_scope", "needs_reauth"]) {
      expect(stravaPanelModel(ok({ keysReady: false, connection: conn(s) }), NOW).kind).toBe("connected_no_keys");
    }
  });
  it("다른 관리자 연결은 상태와 연결한 때만", () => {
    const m = stravaPanelModel(ok({ connection: { ok: true, state: "connected_other", connected_at: "2026-12-08T23:10:00Z" }, overview: null }), NOW);
    expect(m).toEqual({ kind: "connected_other", connectedAt: "2026-12-08T23:10:00Z" });
  });
  it("남은 분은 올림, 지났으면 null. 한도 멈춤은 rate_limited_until로", () => {
    const m = stravaPanelModel(ok({ connection: conn("connected", { next_fetch_at: "2026-12-09T00:13:01Z", rate_limited_until: "2026-12-09T00:13:01Z" }) }), NOW);
    expect(m).toMatchObject({ kind: "connected", waitMinutes: 14, rateLimited: true });
    const past = stravaPanelModel(ok({ connection: conn("connected", { next_fetch_at: "2026-12-08T23:59:00Z" }) }), NOW);
    expect(past).toMatchObject({ waitMinutes: null, rateLimited: false });
  });
});

describe("결과 안내 21개", () => {
  it("Backend 결과 코드 목록과 정확히 같다", () => {
    expect(Object.keys(STRAVA_RESULT_NOTICES).sort()).toEqual([...STRAVA_RESULTS].sort());
    expect(Object.keys(STRAVA_RESULT_NOTICES)).toHaveLength(21);
  });
  it("성공은 기본, 실패는 오류, 설정·권한은 경고, 목록 밖은 아무것도 없음", () => {
    expect(stravaResultNotice("connected")).toEqual({ tone: "info", text: "Strava에 연결했습니다" });
    expect(stravaResultNotice("exchange_failed")).toEqual({ tone: "error", text: "Strava 연결을 마치지 못했습니다. 잠시 뒤 다시 해 주세요" });
    expect(stravaResultNotice("keys_missing")?.tone).toBe("warning");
    expect(stravaResultNotice("rate_limited")).toEqual({ tone: "warning", text: "잠시 뒤 다시 받습니다" });
    for (const bad of ["", "toString", "__proto__", "<script>", ["connected"], undefined]) expect(stravaResultNotice(bad)).toBeNull();
  });
});

describe("상태별 화면", () => {
  it("연결됨(A안): 머리 요약·지표 5칸·리듬 7칸, 날짜 딱지 넷, View on Strava(새 창, noopener), Powered by, 지금 받기·연결 끊기", () => {
    const h = view(ok());
    expect(h).toContain('<span class="ds-st-lux-status ds-st-lux-status--ok">연결됨</span>');
    expect(h).toContain('<p class="ds-st-lux-sync">최근 수신 12. 9. 08:42</p>');
    expect(h).toContain("최근 7일 누적 주행 거리 (5일 주행 · 6건)</span><span class=\"ds-st-lux-big-val\">141.3</span>");
    expect(h).toContain("<span>주간 목표 269.5km (하루 38.5km × 7일)</span><strong>52.4% 달성</strong>");
    expect(h).toContain('<div class="ds-st-lux-goal-bar" aria-hidden="true"><span style="width:52.4%"></span></div>');
    expect(h.match(/<div class="ds-st-lux-kpi[^"]*">/g)).toHaveLength(5);
    expect(h).toContain("<dt>7일 총 주행 시간</dt><dd>7:19:55</dd>");
    expect(h).toContain("<dt>평균 주행 속도</dt><dd>19.3km/h</dd>");
    expect(h).toContain('<div class="ds-st-lux-kpi ds-st-lux-kpi--warn"><dt>공개 기록에 안 적은 날</dt><dd>1일<small>12. 6.</small></dd></div>');
    expect(h).toContain('<h3 id="st-rhythm">최근 7일 주행 리듬</h3>');
    expect(h.match(/<li class="ds-st-lux-daycol[^"]*">/g)).toHaveLength(7);
    expect(h).toContain('<span class="ds-st-lux-dayval">52.6<span class="ds-visually-hidden">km</span></span>');
    expect(h).toContain("<h4>12. 8. (화) · 합계 52.6km</h4>");
    expect(h).toContain('<span class="ds-st-lux-sport">그래블</span>');
    expect(h).toContain("<span>평균 29.6km/h</span>");
    expect(h).toContain("공개 기록 27.4km 같음");
    expect(h).toContain('<li class="ds-st-lux-day ds-st-lux-day--miss">');
    expect(h).toContain('<span class="ds-pp-badge ds-pp-badge--todo">공개 기록 안 적음</span>');
    expect(h).toContain('<span class="ds-pp-badge ds-pp-badge--off">공개 기록에 쉬는 날로 적음</span>');
    expect(h).toContain('<span class="ds-pp-badge ds-pp-badge--warn">공개 기록 25km, 0.1km 차이</span>');
    expect(h).toContain('<a class="ds-st-view" href="https://www.strava.com/activities/101" target="_blank" rel="noopener noreferrer">View on Strava</a>');
    expect(h).not.toContain("evil.example");
    expect(h.match(/View on Strava/g)).toHaveLength(5);
    expect(h).toContain(`<img class="ds-st-brand" src="${STRAVA_POWERED_IMG}" width="365" height="37" alt="Powered by Strava"/>`);
    const f = forms(h);
    expect(f.some((x) => x.includes('action="/api/admin/strava/sync"') && x.includes('method="post"') && !x.includes("disabled"))).toBe(true);
    const d = f.find((x) => x.includes('action="/api/admin/strava/disconnect"')) ?? "";
    expect(d).toMatch(/<textarea name="reason" maxLength="500" required=""><\/textarea>/);
    expect(d).toContain("연결 끊고 받은 기록 지우기");
    expect(h).not.toContain("/api/admin/strava/connect");
    expect(h).not.toMatch(/자동으로 채우기|채워 넣기/);
  });
  it("지금 받기 대기: 단추 잠김 + 남은 분, 한도 멈춤이면 위 안내", () => {
    const h = view(ok({ connection: conn("connected", { next_fetch_at: "2026-12-09T00:13:01Z", rate_limited_until: "2026-12-09T00:13:01Z" }) }));
    expect(h).toContain('<button class="ds-button ds-st-lux-sync-btn" type="submit" disabled="">지금 받기</button>');
    expect(h).toContain("14분 뒤에 다시 받을 수 있습니다(15분에 한 번).");
    expect(h).toContain("<strong class=\"ds-notice-title\">잠시 뒤 다시 받습니다</strong>");
    expect(h).toContain("보이는 기록은 12. 9. 08:42에 받은 것입니다.");
  });
  it("연결 전: 공식 Connect 그림 단추(POST, 그림 크기 그대로), 설명 세 줄", () => {
    const h = view(ok({ connection: { ok: true, state: "not_connected" }, overview: null }));
    const c = forms(h).find((x) => x.includes("/api/admin/strava/connect")) ?? "";
    const open = c.match(/^<form [^>]*>/)?.[0] ?? "";
    for (const a of ['class="ds-st-connect"', 'method="post"', 'action="/api/admin/strava/connect"']) expect(open).toContain(a);
    expect(c).toContain(`<button type="submit" class="ds-st-connect-btn"><img src="${STRAVA_CONNECT_IMG}" width="237" height="48" alt="Connect with Strava"/></button></form>`);
    expect(h).toContain("연결 안 됨");
    expect(h.match(/<li>/g)).toHaveLength(3);
    expect(h).not.toContain("ds-st-lux-kpis");
    expect(h).not.toContain("ds-st-lux-rhythm");
    expect(h).not.toContain("/api/admin/strava/sync");
  });
  it("준비 중·키 없음·다른 관리자: 연결 단추 없음, 숫자·양식 없음", () => {
    const pre = view(ok({ storageReady: false, connection: { state: "not_connected" }, overview: null }));
    expect(pre).toContain("준비 중");
    expect(pre).toContain("서버 설정이 끝나야 연결할 수 있습니다");
    const keys = view(ok({ keysReady: false, connection: { state: "not_connected" }, overview: null }));
    expect(keys).toContain("Strava 키를 먼저 넣어 주세요");
    expect(keys).toContain('href="/admin/distribution/connections#cn-keys-strava"');
    const other = view(ok({ connection: { ok: true, state: "connected_other", connected_at: "2026-12-08T23:10:00Z" }, overview: null }));
    expect(other).toContain("다른 관리자가 연결함");
    expect(other).toContain("연결한 때: 12. 9. 08:10");
    for (const h of [pre, keys, other]) {
      expect(forms(h)).toEqual([]);
      expect(h).not.toMatch(/km|ds-st-lux-kpis|ds-st-lux-rhythm|ds-st-lux-sync|View on Strava|<img/);
    }
  });
  it("일부만: 경고 + 다시 연결 + 요약 + 지금 받기", () => {
    const h = view(ok({ connection: conn("limited_scope") }));
    expect(h).toContain('<span class="ds-st-lux-status ds-st-lux-status--warn">일부만 보임</span>');
    expect(h).toContain("ds-st-lux-kpis");
    expect(h).toContain("&#x27;나만 보기&#x27; 활동은 받지 못합니다");
    expect(h).toContain('alt="Connect with Strava (다시 연결)"');
    expect(h).toContain("/api/admin/strava/sync");
  });
  it("다시 연결 필요: 오류 안내 + 다시 연결 + 요약, 지금 받기 숨김, 끊기는 보임", () => {
    const h = view(ok({ connection: conn("needs_reauth") }));
    expect(h).toContain("다시 연결 필요");
    expect(h).toContain("/api/admin/strava/connect");
    expect(h).not.toContain("/api/admin/strava/sync");
    expect(h).toContain("/api/admin/strava/disconnect");
    expect(h).toContain("ds-st-lux-kpis");
  });
  it("연결됨 + 키 없음: 경고 + 요약, 지금 받기·연결 단추 숨김, 끊기 보임", () => {
    const h = view(ok({ keysReady: false }));
    expect(h).toContain('<span class="ds-st-lux-status ds-st-lux-status--warn">키 없음</span>');
    expect(h).toContain("ds-st-lux-kpis");
    expect(h).toContain("Strava 키가 없어 새 기록을 받지 못합니다");
    expect(h).not.toContain("/api/admin/strava/sync");
    expect(h).not.toContain("/api/admin/strava/connect");
    expect(h).toContain("/api/admin/strava/disconnect");
  });
  it("본인 연결인데 overview를 못 읽으면 오류 안내(숫자 없음), 읽기 실패 전체는 오류 구역", () => {
    const h = view(ok({ overview: null }));
    expect(h).toContain("Strava 기록을 불러오지 못했습니다");
    expect(h).not.toMatch(/ds-st-lux-kpis|ds-st-lux-rhythm|km/);
    expect(h).toContain("/api/admin/strava/disconnect");
    expect(view({ status: "error" })).toContain("Strava 상태를 불러오지 못했습니다");
  });
});

describe("직접 입력과 나란히, 자동 채우기 0", () => {
  const overview: TrainingAdminOverview = {
    today: "2026-12-09",
    settings: { trainingStartDate: "2026-12-01", activeSource: "admin_manual", version: 1 },
    approved: null, pending: null, entries: [], events: [],
  };
  const noop = async (p: TrainingFormState) => p;
  const actions = { setEntry: noop, clearEntry: noop, setStartDate: noop, approve: noop, reject: noop, withdraw: noop, republish: noop };
  const withPanel = renderToStaticMarkup(createElement(TrainingAdminView, { overview, actions, strava: createElement(StravaPanel, { model: stravaPanelModel(ok(), NOW) }) }));
  const without = renderToStaticMarkup(createElement(TrainingAdminView, { overview, actions }));
  it("Strava 구역이 있으면 날짜별 기록 입력과 한 묶음(ds-st-pair), Strava가 먼저", () => {
    const pair = withPanel.slice(withPanel.indexOf('<div class="ds-st-wrap"><div class="ds-st-pair">'));
    expect(pair.indexOf('<section class="ds-st-lux"')).toBeGreaterThan(0);
    expect(pair.indexOf('<section class="ds-st-lux"')).toBeLessThan(pair.indexOf('aria-labelledby="train-admin-new"'));
    expect(withPanel).toContain("Strava 기록을 보고 직접 적어 주세요(자동으로 채우지 않습니다).");
  });
  it("날짜 칸은 운영 규칙 그대로(오늘 기록 없으면 오늘), 거리 칸은 비움: Strava 값(안 적은 날 12-06, 27.4 등)이 양식에 없음", () => {
    const form = withPanel.slice(withPanel.indexOf('aria-labelledby="train-admin-new"'), withPanel.indexOf('aria-labelledby="train-admin-list"'));
    const date = form.match(/<input id="train-new-date"[^>]*>/)?.[0] ?? "";
    expect(date).toContain('value="2026-12-09"');
    expect(date).toContain('max="2026-12-09"');
    expect(form.match(/<input id="train-new-km"[^>]*>/)?.[0] ?? "").toContain('value=""');
    expect(form).not.toMatch(/2026-12-06|27\.4|141\.3|ds-st-/);
  });
  it("Strava 구역이 없으면 예전 배치 그대로(묶음·안내 문장 없음)", () => {
    expect(without).not.toContain("ds-st-");
    expect(without).not.toContain("Strava");
    expect(without).toContain("이미 입력했거나 지운 날짜는 아래 목록에서 고칩니다.</p>");
  });
});

describe("배선과 공식 그림", () => {
  it("page는 Backend loadStravaAdminView 결과만 그리고, 직접 입력 서버 동작에는 Strava를 넘기지 않음", () => {
    const p = src("src/app/admin/training/page.tsx");
    expect(p).toContain('import { loadStravaAdminView } from "@/server/strava/service";');
    expect(p).toContain("strava={<StravaPanel model={stravaPanelModel(strava)} />}");
    expect(p).toContain("stravaResultNotice(params.strava)");
    expect(src("src/app/admin/training/actions.ts")).not.toMatch(/strava/i);
  });
  it("공식 그림 두 개는 Strava 브랜드 자료 원본과 바이트가 같다(고치지 않음)", () => {
    const sha = (p: string) => createHash("sha256").update(readFileSync(join(process.cwd(), "public", p))).digest("hex");
    expect(sha(STRAVA_CONNECT_IMG)).toBe("cc5b78798ae02919cfde7c2d9f66a9298e51d2c0bb3e9523c9d9b1aec8a63857");
    expect(sha(STRAVA_POWERED_IMG)).toBe("888fdbc996942fe2420bf10c8d47612585e522fd3ebed0043c43487f87d43287");
  });
  it("키 저장 화면 Strava 묶음: 두 칸 + 발급처 링크 + 콜백 도메인 안내", () => {
    const s = KEY_SECTIONS.find((x) => x.id === "cn-keys-strava");
    expect(s?.providers).toEqual(["strava_client_id", "strava_client_secret"]);
    expect(s?.note).toContain("Authorization Callback Domain에는 이 사이트의 도메인을 적습니다.");
    expect(KEY_ISSUE_URL.strava_client_id).toBe("https://www.strava.com/settings/api");
    expect(KEY_ISSUE_URL.strava_client_secret).toBe("https://www.strava.com/settings/api");
  });
});
