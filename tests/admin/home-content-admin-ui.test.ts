/**
 * HOME-CONTENT r1 Front: 관리자 /admin/home-content 양식과 공개 홈 연결.
 * - 양식이 실제로 그리는 칸(name·value)으로 FormData를 만들어 Backend parseHomeContentForm에 넣고 계약 값으로 돌아오는지 본다.
 * - 저장 뒤 공개 읽기(loadHomeContent) 값이 홈 HTML에 그대로 나오는지 본다(저장 직후 반영 검수의 화면 쪽).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HOME_CONTENT_DEFAULTS, type HomeContent } from "@/lib/content/home-content";
import { parseHomeContentForm, type HomeContentAdminData } from "@/server/home-content/admin-core";
import { loadHomeContent } from "@/server/public-feed/home-content-source-core";
import { ADMIN_MENU } from "@/components/admin/admin-menu-links";
import { ProjectHome } from "@/components/project-home";
import { HomeContentForm } from "@/app/admin/home-content/_view/home-content-form";
import {
  changedKeysText, departurePreview, formValuesOf, goalPreview, homeContentFailureText, homeContentPageNotice, kmTextToMeters, kstStamp, metersToKmText,
} from "@/app/admin/home-content/_view/home-content-labels";

// 12-14 주인님 확정 문구로 기본 출항일이 2029-03-15가 됐다(DEC-HOME-HERO-COPY-20261214). 미정 칸 동작은 미정 값을 직접 넣어 본다.
const TBD_CONTENT: HomeContent = { ...HOME_CONTENT_DEFAULTS, hero: { ...HOME_CONTENT_DEFAULTS.hero, departureDate: "TBD" } };
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const data = (content: HomeContent, extra: Partial<HomeContentAdminData> = {}): HomeContentAdminData =>
  ({ content, defaults: HOME_CONTENT_DEFAULTS, version: 7, updatedAt: "2026-12-11T05:04:00Z", events: [], ...extra });
const form = (d: HomeContentAdminData) => renderToStaticMarkup(createElement(HomeContentForm, { data: d, action: async (p) => p }));
const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** 브라우저가 보낼 값만 모은다: 잠긴(disabled) 칸·이름 없는 칸은 빼고, textarea 안 글은 첫 줄바꿈 처리 없이 그대로. */
function submitted(html: string): Map<string, string> {
  const fd = new Map<string, string>();
  for (const m of html.matchAll(/<input ([^>]*?)\/?>/g)) {
    const a = m[1] ?? "";
    const name = /\bname="([^"]*)"/.exec(a)?.[1];
    if (!name || /\bdisabled=""/.test(a) || /type="checkbox"/.test(a)) continue;
    fd.set(name, unescape(/\bvalue="([^"]*)"/.exec(a)?.[1] ?? ""));
  }
  for (const m of html.matchAll(/<textarea ([^>]*)>([\s\S]*?)<\/textarea>/g)) {
    const name = /\bname="([^"]*)"/.exec(m[1] ?? "")?.[1];
    if (name) fd.set(name, unescape(m[2] ?? ""));
  }
  return fd;
}
const withoutGoal = (m: HomeContent["metrics"]) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== "trainingGoalMeters"));
const asForm = (m: Map<string, string>) => ({ get: (k: string) => m.get(k) ?? null });

const CUSTOM: HomeContent = {
  hero: {
    eyebrow: "Odyssey 2030", titleLines: ["바다 건너,", "Ride on"], titleAccent: "Ride", lead: "새 소개·문구입니다.",
    departureLabel: "출항일", departureDate: "2029-03-15", note: null, ctaLabel: "최신콘텐츠 보기", // R4: 양식에 칸이 붙기 전엔 기본값으로 저장
  },
  metrics: {
    eyebrow: "숫자", title: "새 구역 제목", trainingDailyMeters: 40_250, trainingDays: 900, trainingGoalMeters: 36_225_000,
    journeyPlanKm: 30_000, journeyPlanScopeLabel: "육로", journeySegments: 12, journeyDaysEstimate: 380,
  },
};

describe("관리자 양식 ↔ 저장 계약", () => {
  it("기본값을 그린 양식을 그대로 보내면 기본값 그대로 해석된다(칸 이름이 계약 §3과 같음)", () => {
    const html = form(data(HOME_CONTENT_DEFAULTS));
    const fd = submitted(html);
    const parsed = parseHomeContentForm(asForm(fd));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const metrics = withoutGoal(HOME_CONTENT_DEFAULTS.metrics);
    expect(parsed.params.p_content).toEqual({ hero: { ...HOME_CONTENT_DEFAULTS.hero }, metrics });
    expect(parsed.params.p_expected_version).toBe(7);
    expect(parsed.params.p_reason).toBeNull();
  });

  it("미정이면 날짜 칸이 잠기고 체크돼 있어 보내지 않는다 → 저장값 TBD", () => {
    const html = form(data(TBD_CONTENT));
    expect(html).toContain('<input type="checkbox" aria-controls="he-departureDate" checked=""/>');
    expect(html).toMatch(/<input id="he-departureDate" type="date" disabled=""[^>]*name="departureDate" value=""\/>/);
    expect(submitted(html).has("departureDate")).toBe(false);
    expect(html).toContain("홈 표시: 202X년 xx월 xx일 (미정)");
  });

  it("확정일·빈 강조·빈 보조 문구·소수 하루 거리도 왕복한다", () => {
    const html = form(data(CUSTOM));
    expect(html).toContain('<input type="checkbox" aria-controls="he-departureDate"/>');
    expect(html).toContain('<input id="he-departureDate" type="date" aria-describedby="he-departureDate-hint" name="departureDate" value="2029-03-15"/>');
    const parsed = parseHomeContentForm(asForm(submitted(html)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const metrics = withoutGoal(CUSTOM.metrics);
    expect(parsed.params.p_content).toEqual({ hero: CUSTOM.hero, metrics });
    expect(html).toContain("홈 표시: 2029년 3월 15일");
  });

  it("목표 거리는 입력 칸이 아니고 계산값 한 줄", () => {
    const html = form(data(HOME_CONTENT_DEFAULTS));
    expect(html).not.toMatch(/name="trainingGoal/);
    expect(html).toContain("자동 계산 목표 거리: 38,500km (하루 38.5km × 1,000일)");
  });

  it("훈련 숫자는 도전 수치 구역의 훈련 계획이라고 밝힌다(훈련 카드·Strava와 잇지 않음)", () => {
    const html = form(data(HOME_CONTENT_DEFAULTS));
    expect(html).toContain("2. 도전 수치(홈 「숫자로 보는 도전」 구역)");
    expect(html).toContain('<p class="ds-he-hint" id="he-train-help">홈 도전 수치 구역의 훈련 계획 숫자입니다. 훈련 기록 카드와 Strava 기록의 하루 <span class=\"ds-nowrap\">목표(38.5km)는</span> 바뀌지 않습니다.</p>');
    expect(html).toMatch(/id="he-trainingDailyKm"[^>]*aria-describedby="he-train-help he-trainingDailyKm-hint"/);
    expect(html).toMatch(/id="he-trainingDays"[^>]*aria-describedby="he-train-help he-trainingDays-hint"/);
    const form_ = src("src/app/admin/home-content/_view/home-content-form.tsx");
    expect(form_).not.toMatch(/from "[^"]*(strava|training-card|training\/)/i);
  });

  it("단위 상자·범위 접미사 '계획 합계'·예상 기간 접두 '약'", () => {
    const html = form(data(HOME_CONTENT_DEFAULTS));
    expect(html).toContain('<span class="ds-unit-suffix" aria-hidden="true">계획 합계</span>');
    expect(html).toContain('<span class="ds-unit-prefix" aria-hidden="true">약</span>');
    expect(html).toContain("홈 표시: 자전거 구간 계획 합계");
  });

  it("상태 줄·단추 이름·저장 사유는 액션 바 위·기록은 접기", () => {
    const html = form(data(HOME_CONTENT_DEFAULTS, { events: [{ type: "content_saved", at: "2026-12-11T05:04:00Z", byMe: true, reason: "제목 손봄", changedKeys: ["hero.titleLines", "metrics.trainingDays"] }] }));
    expect(html).toContain('<p class="ds-he-actions-meta" role="status">마지막 저장: 2026.12.11 14:04</p>');
    expect(html).toContain(">기본값 불러오기</button>");
    expect(html).toContain(">저장 후 홈에 반영</button>");
    expect(html.indexOf('id="he-reason"')).toBeLessThan(html.indexOf('class="ds-he-actions"'));
    expect(html).toMatch(/<details class="ds-train-fold ds-he-history"><summary><h2>최근 저장 기록<\/h2><\/summary>/);
    expect(html).toContain("2026.12.11 14:04</span> · 나 · 큰 제목, 훈련 일수<span class=\"ds-he-event-reason\"> · 사유: 제목 손봄</span>");
  });

  it("양식은 <form action>이 아니라 onSubmit 방식(실패 때 입력값 보존), 미검증 제출 허용(서버 판정)", () => {
    const html = form(data(HOME_CONTENT_DEFAULTS));
    expect(html).toMatch(/^<form class="ds-he-form" noValidate=""|^<form class="ds-he-form" novalidate=""/);
    expect(html).not.toMatch(/<form[^>]*action=/);
    const f = src("src/app/admin/home-content/_view/home-content-form.tsx");
    expect(f).toContain("e.preventDefault();");
    expect(f).toContain("startTransition(() => dispatch(fd));");
    expect(f).not.toMatch(/defaultValue=/);
  });
});

describe("화면 글 함수", () => {
  it("km 글 ↔ 미터", () => {
    expect([metersToKmText(38_500), metersToKmText(40_000), metersToKmText(40_005)]).toEqual(["38.5", "40", "40.005"]);
    expect([kmTextToMeters("38.5"), kmTextToMeters("38.5555"), kmTextToMeters("0"), kmTextToMeters("1,000")]).toEqual([38_500, null, null, null]);
  });
  it("미리보기 줄", () => {
    expect(goalPreview("40.25", "900")).toBe("자동 계산 목표 거리: 36,225km (하루 40.25km × 900일)");
    expect(goalPreview("x", "900")).toContain("올바르게 넣으면");
    expect(departurePreview(false, "2029-02-30")).toContain("날짜를 고르거나");
    expect(departurePreview(false, "2029-09-01")).toBe("홈 표시: 2029년 9월 1일");
  });
  it("주소 안내는 saved|unchanged만, 실패 안내는 입력 보존을 말한다", () => {
    expect(homeContentPageNotice("saved")).toBe("저장했습니다. 공개 홈에 바로 반영됩니다.");
    expect(homeContentPageNotice("unchanged")).toBe("바뀐 내용이 없어 그대로 두었습니다.");
    expect([homeContentPageNotice("denied"), homeContentPageNotice(["saved"]), homeContentPageNotice(undefined)]).toEqual([null, null, null]);
    expect(homeContentFailureText("version_conflict")).toBe("그 사이 다른 저장이 있었습니다. 새로 불러온 뒤 다시 저장해 주세요. 입력한 내용은 그대로 남아 있습니다.");
  });
  it("기록 시각은 한국 시각, 모르는 키는 기타", () => {
    expect(kstStamp("2026-12-10T15:30:00Z")).toBe("2026.12.11 00:30");
    expect(changedKeysText(["hero.zzz"])).toBe("기타");
    expect(changedKeysText([])).toBe("바뀐 칸 없음");
  });
  it("양식 값은 기본값에서 출항일·하루 거리 글로(미정 값이면 미정 체크)", () => {
    expect(formValuesOf(HOME_CONTENT_DEFAULTS)).toMatchObject({ departureTbd: false, departureDate: "2029-03-15", trainingDailyKm: "38.5", heroTitleLines: "고희에 떠나는 원더풀 오디세이,\n페달로 지구 한 바퀴를 잇다" });
    expect(formValuesOf(TBD_CONTENT)).toMatchObject({ departureTbd: true, departureDate: "" });
  });
});

describe("관리자 메뉴·화면 틀", () => {
  it("메뉴 '홈화면관리'는 워드프레스 바로 뒤", () => {
    const labels = ADMIN_MENU.map((m) => m.label);
    expect(labels.indexOf("워드프레스") + 1).toBe(labels.indexOf("홈화면관리"));
    expect(ADMIN_MENU.find((m) => m.label === "홈화면관리")?.href).toBe("/admin/home-content");
  });
  it("화면은 Backend 읽기·서버 동작만 쓰고 adminWords 틀, 새 버전이면 양식을 새로 시작", () => {
    const p = src("src/app/admin/home-content/page.tsx");
    expect(p).toContain("getHomeContentAdmin()");
    expect(p).toContain("action={saveHomeContentAction}");
    expect(p).toContain("key={result.data.version}");
    expect(p.match(/adminWords/g)?.length).toBe(2);
    expect(p).not.toMatch(/keepAll|service_role|createClient/);
  });
});

describe("공개 홈 연결", () => {
  const fake = (payload: unknown) => () => ({ rpc: async () => ({ data: payload, error: null }) });

  it("page는 다른 로더와 함께 홈 콘텐츠를 읽어 ProjectHome에 넘긴다", () => {
    const p = src("src/app/page.tsx");
    expect(p).toContain('import { getHomeContent } from "@/server/public-feed/home-content-source";');
    expect(p).toMatch(/await Promise\.all\(\[[^\]]*loadStrava\(\), loadHomeContentSafe\(\)[,\]]/);
    expect(p).toMatch(/<ProjectHome [^>]*content=\{content\}[^>]*\/>;/);
  });

  it("저장 뒤 공개 읽기 값이 홈에 그대로 나온다(첫 화면·출항일·도전 수치)", async () => {
    const content = await loadHomeContent(fake(CUSTOM));
    const html = renderToStaticMarkup(createElement(ProjectHome, { content }));
    expect(html).toContain('<p class="ds-hero-photo-kicker" lang="en">Odyssey 2030</p>');
    expect(html).toContain('<h1 id="home-title"><span class="ds-hero-photo-line">바다 건너,</span> <span class="ds-hero-photo-line" lang="en"><span class="ds-hero-photo-accent">Ride</span> on</span></h1>');
    expect(html).toContain('<p class="ds-lead">새 소개·<wbr/>문구입니다.</p>');
    expect(html).toContain('<div><dt>출항일</dt><dd><time dateTime="2029-03-15">2029년 3월 15일</time></dd></div>');
    expect(html).not.toContain("ds-hero-note");
    expect(html).toContain('<p class="ds-eyebrow">숫자</p><h2 id="metrics-title">새 구역 제목</h2>');
    expect(html).toContain("36,225<small aria-hidden=\"true\">km</small>");
    expect(html).toContain("하루 40.25km × 900일");
    expect(html).toContain("30,000<small aria-hidden=\"true\">km</small>");
    expect(html).toContain("육로 계획 합계");
    expect(html).toContain("12<small aria-hidden=\"true\">개</small>");
    expect(html).toContain('<small class="ds-metric-pre">약</small>380<small aria-hidden="true">일</small>');
  });

  it("공개 읽기 실패·모양 오류면 홈 기본값과 최신콘텐츠 안내를 표시한다", async () => {
    const content = await loadHomeContent(fake({ nope: 1 }));
    const html = renderToStaticMarkup(createElement(ProjectHome, { content }));
    expect(html).toContain('<h1 id="home-title"><span class="ds-hero-photo-line">고희에 떠나는 원더풀 오디세이,</span> <span class="ds-hero-photo-line"><span class="ds-hero-photo-accent">페달</span>로 지구 한 바퀴를 잇다</span></h1>');
    expect(html).toContain("38,500<small aria-hidden=\"true\">km</small>");
    expect(html).toContain("게시가 확인된 글과 채널별 준비 상태는 최신콘텐츠에서 확인할 수 있습니다.");
  });

  it("강조 글이 없거나 제목에 없으면 강조 없이 그린다", () => {
    const html = renderToStaticMarkup(createElement(ProjectHome, { content: { ...CUSTOM, hero: { ...CUSTOM.hero, titleAccent: null } } }));
    expect(html).not.toContain("ds-hero-photo-accent");
  });
});

describe("최신콘텐츠 버튼 문구(LATEST-CONTENT R4, 칸 heroCtaLabel)", () => {
  const withCta = (ctaLabel: string): HomeContent => ({ ...HOME_CONTENT_DEFAULTS, hero: { ...HOME_CONTENT_DEFAULTS.hero, ctaLabel } });

  it("출항일 칸 제목 다음, 보조 안내 문구 앞에 칸이 있고 저장하면 그 값이 그대로 간다", () => {
    const html = form(data(withCta("새 글 모아 보기")));
    const tag = /<input id="he-heroCtaLabel"[^>]*>/.exec(html)?.[0] ?? "";
    for (const a of ['name="heroCtaLabel"', 'value="새 글 모아 보기"', 'maxLength="30"', 'aria-describedby="he-heroCtaLabel-hint"']) expect(tag).toContain(a);
    expect(html).toContain('<span class="ds-unit-suffix" aria-hidden="true">/latest-content</span>');
    expect(html.indexOf('name="departureLabel"')).toBeLessThan(html.indexOf('name="heroCtaLabel"'));
    expect(html.indexOf('name="heroCtaLabel"')).toBeLessThan(html.indexOf('name="heroNote"'));
    const fd = submitted(html);
    const parsed = parseHomeContentForm({ get: (k: string) => fd.get(k) ?? null });
    expect(parsed.ok && parsed.params.p_content.hero.ctaLabel).toBe("새 글 모아 보기");
  });

  it("홈 첫 단추 글자는 hero.ctaLabel, 주소는 /latest-content 고정", () => {
    const html = renderToStaticMarkup(createElement(ProjectHome, { content: withCta("새 글 모아 보기") }));
    expect(html).toContain('<a class="ds-button ds-button--primary" href="/latest-content">새 글 모아 보기 <span aria-hidden="true">→</span></a>');
    const def = renderToStaticMarkup(createElement(ProjectHome, {}));
    expect(def).toContain('href="/latest-content">최신콘텐츠 보기 <span aria-hidden="true">→</span></a>');
  });
});
