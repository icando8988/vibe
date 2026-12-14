import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEPARTURE_DATE_TBD } from "@/lib/domain/departure-countdown";
import { HomeDepartureFact } from "@/components/home-departure-fact";
import { ProjectHome } from "@/components/project-home";
import { HOME_CONTENT_DEFAULTS } from "@/lib/content/home-content";

const fact = (departureDate: string | null | undefined) => renderToStaticMarkup(createElement(HomeDepartureFact, { departureDate }));
const TBD_FACT = '<div><dt>부산항 출항 예정일</dt><dd><span class="ds-date-tbd">202X년 xx월 xx일</span><span class="ds-visually-hidden">(미정)</span></dd></div>';
const FALLBACK_FACT = "<div><dt>일정</dt><dd>출발일 미정</dd></div>";
// 계산된 날짜·남은 날·배지·time이 새지 않았는지(자리 표시 "202X년"은 숫자 4자리가 아니라 걸리지 않음)
const LEAK = /\d+일|D[-+]|D-DAY|\d{4}년|<time|출항까지|출항한 지|오늘 부산항/;

describe("HOME-02 홈 출항일 칸", () => {
  it("미정(TBD): 승인 글자와 숨은 (미정) 순서 그대로, 계산·배지·time 없음", () => {
    const h = fact(DEPARTURE_DATE_TBD);
    expect(h).toBe(TBD_FACT);
    expect(h).not.toMatch(LEAK);
    expect(h.indexOf("202X년 xx월 xx일")).toBeLessThan(h.indexOf("(미정)"));
  });

  it("확정일(HOME-CONTENT r1, 관리자 저장): 칸 제목 + time 날짜, 남은 날·배지 없음, 칸 제목은 넘긴 값", () => {
    expect(fact("2029-03-15")).toBe('<div><dt>부산항 출항 예정일</dt><dd><time dateTime="2029-03-15">2029년 3월 15일</time></dd></div>');
    expect(renderToStaticMarkup(createElement(HomeDepartureFact, { departureDate: "2029-09-01", label: "출항일" }))).toBe('<div><dt>출항일</dt><dd><time dateTime="2029-09-01">2029년 9월 1일</time></dd></div>');
    expect(fact("2029-03-15")).not.toMatch(/D[-+]|D-DAY|출항까지|출항한 지/);
  });

  it("미정·확정일이 아닌 값(값 없음·형식 오류·없는 날·TBD 비슷한 값): 기존 칸 그대로", () => {
    for (const other of [null, undefined, "", "tbd", " TBD", "TBD ", "202X년 xx월 xx일", "2029-02-30", "2029-3-15"]) {
      expect(fact(other)).toBe(FALLBACK_FACT);
    }
  });
});

describe("HOME-02 홈 히어로 연결", () => {
  // 12-14 주인님 확정 문구로 기본 출항일이 2029-03-15(DEC-HOME-HERO-COPY-20261214). 미정 칸은 미정 값을 넣어 따로 본다.
  const html = renderToStaticMarkup(createElement(ProjectHome, {}));
  const facts = html.match(/<dl class="ds-hero-photo-facts">([\s\S]*?)<\/dl>/)?.[1] ?? "";
  const tbdContent = { ...HOME_CONTENT_DEFAULTS, hero: { ...HOME_CONTENT_DEFAULTS.hero, departureDate: DEPARTURE_DATE_TBD } };
  const tbdHtml = renderToStaticMarkup(createElement(ProjectHome, { content: tbdContent }));
  const heroOf = (h: string) => h.match(/<section class="ds-hero ds-hero--photo ds-hero--portrait"[\s\S]*?<\/section>/)?.[0] ?? "";

  it("히어로 사실 칸: 출항일 칸 하나만(적도 둘레 칸 삭제), 기본값은 확정일, 미정 값이면 미정 칸, 기존 '출발일 미정' 칸은 없음", () => {
    expect(facts).toBe('<div><dt>부산항 출항 예정일</dt><dd><time dateTime="2029-03-15">2029년 3월 15일</time></dd></div>');
    expect(tbdHtml.match(/<dl class="ds-hero-photo-facts">([\s\S]*?)<\/dl>/)?.[1]).toBe(TBD_FACT);
    expect(html).not.toContain("출발일 미정");
    expect(tbdHtml).not.toContain("출발일 미정");
  });

  it("히어로에 남은 날·D-N/D+가 새지 않음(확정일은 time 날짜 하나만, 미정이면 time 없음)", () => {
    const hero = heroOf(html);
    expect(hero).toContain("ds-hero-photo-facts");
    expect(hero).not.toMatch(/D[-+]\d|D-DAY|출항까지|출항한 지/);
    expect(hero.match(/<time/g)?.length).toBe(1);
    expect(heroOf(tbdHtml)).not.toMatch(/D[-+]\d|D-DAY|출항까지|출항한 지|<time/);
  });

  it("브랜드·날짜 아닌 히어로 문구 유지", () => {
    expect(html).toContain('<p class="ds-hero-photo-kicker" lang="en">Wonderful_Odyssey</p>'); // 주인님 12-10 큰 문구 변경(FRONT-HOME-HERO-B)
    expect(html).toContain("고희에 떠나는 원더풀 오디세이,");
    expect(html).toContain("1,000일의 매일 38.5km 훈련을 거쳐 70세에 시작하는 자전거 세계일주.");
    expect(html).toContain("지구별여행자 원민철이"); // 12-14 주인님 확정 소개 문구에 이름이 들어감(옛 '이름 없음' 검사 대체)
    expect(html).not.toContain("적도 기준 지구 둘레");
    expect(html).not.toContain("40,075");
    expect(html).toContain("도전 이야기 읽기");
    expect(html).not.toContain("분위기 연출용");
    expect(html).not.toMatch(/CC BY|Wikimedia|크기 조정/);
  });
});
