/**
 * FRONT-HOME-HERO-B(2026-12-10): 홈 히어로 B안(주인님 확정) + 큰 문구 "Wonderful_Odyssey / 지구 한 바퀴, 페달로 잇는 mission".
 * 시안 results/DESIGN-HOME-HERO-PORTRAIT-PROTO-20261210 8절(proto/home-b-final.html, hp-b.css). 사진 위 글 없음, 큰 사진만 fetchPriority, lazy 없음.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProjectHome } from "@/components/project-home";

const root = process.cwd();
const html = renderToStaticMarkup(createElement(ProjectHome, {})).replace(/<!-- -->/g, "");
const hero = html.match(/<section class="ds-hero ds-hero--photo ds-hero--portrait"[\s\S]*?<\/section>/)?.[0] ?? "";
const figure = hero.match(/<figure class="ds-hero-portrait-figure ds-hero-portrait-figure--wide">[\s\S]*?<\/figure>/)?.[0] ?? "";

describe("홈 히어로 B안", () => {
  it("큰 문구: kicker와 제목 세 줄(mission은 셋째 줄 혼자, lang=en), 페달 금색 강조 유지", () => {
    expect(hero).toContain('<p class="ds-hero-photo-kicker" lang="en">Wonderful_Odyssey</p>');
    expect(hero).toContain('<h1 id="home-title"><span class="ds-hero-photo-line">지구 한 바퀴,</span> <span class="ds-hero-photo-line"><span class="ds-hero-photo-accent">페달</span>로 잇는</span> <span class="ds-hero-photo-line" lang="en">mission</span></h1>');
    expect(hero).not.toContain("잇습니다.");
    expect(hero).not.toContain("출발 준비 중");
  });

  it("글 칸 내용(소개·출항일·두 단추·안내)은 그대로", () => {
    expect(hero).toContain("원더풀의 자전거 세계일주 도전 계획.");
    expect(hero).toContain('<dl class="ds-hero-photo-facts">');
    expect(hero).toContain('<a class="ds-button ds-button--primary" href="/latest-content">최신콘텐츠 보기 <span aria-hidden="true">→</span></a>'); // LATEST-CONTENT: 두 구역을 옮기며 첫 단추를 새 화면으로
    expect(hero).not.toContain("채널별 공개 글 보기");
    expect(hero).toContain("도전 이야기 읽기");
    expect(hero).toContain("구독·신청 기능은 없습니다.");
  });

  it("바탕 사진은 빼고, 글 다음에 액자 사진 두 장(굽은 산길 크게, 상생의 손 작게)", () => {
    expect(hero).not.toContain("ds-hero-photo-media");
    expect(hero).not.toContain("gravel-trail");
    expect(hero.indexOf('class="ds-hero-photo-copy"')).toBeLessThan(hero.indexOf("<figure"));
    expect(figure).toContain('<picture class="ds-hero-portrait-main"><source type="image/webp" srcSet="/images/home/home-hero-portrait-road-sm.webp 960w, /images/home/home-hero-portrait-road.webp 1920w" sizes="(max-width: 700px) calc(100vw - 4.5rem), 34rem"/>');
    expect(figure).toContain('<img src="/images/home/home-hero-portrait-road.jpg" srcSet="/images/home/home-hero-portrait-road-sm.jpg 960w, /images/home/home-hero-portrait-road.jpg 1920w" sizes="(max-width: 700px) calc(100vw - 4.5rem), 34rem" alt="파란 자전거 길 선을 따라 굽은 산길을 달리는 짐 자전거 뒷모습" width="1920" height="1000" fetchPriority="high" decoding="async"/>');
    expect(figure).toContain('<img src="/images/home/home-hero-portrait-hand.jpg" srcSet="/images/home/home-hero-portrait-hand-sm.jpg 600w, /images/home/home-hero-portrait-hand.jpg 1200w" sizes="(max-width: 700px) 40vw, 12rem" alt="호미곶 상생의 손 조형물 앞에서 손바닥으로 조형물을 가리키는 자전거 차림의 원더풀" width="1200" height="1500" decoding="async"/>');
  });

  it("사진 위 글 0(figcaption·글자 없음), 큰 사진만 fetchPriority, lazy 없음, 대체 글 있음", () => {
    expect(figure).not.toContain("<figcaption");
    expect(figure.replace(/<[^>]+>/g, "").trim()).toBe("");
    expect(figure.match(/fetchPriority="high"/g)?.length).toBe(1);
    expect(hero).not.toContain('loading="lazy"');
    for (const alt of figure.match(/alt="([^"]*)"/g) ?? []) expect(alt).not.toBe('alt=""');
  });

  it("가공 사진 8개가 있고 시안 가공본과 바이트가 같다(원본 D:/PDS/Photo는 쓰지 않음), 합계 2MB 미만", () => {
    const names = ["road", "road-sm", "hand", "hand-sm"].flatMap((n) => [`home-hero-portrait-${n}.jpg`, `home-hero-portrait-${n}.webp`]);
    let total = 0;
    for (const n of names) {
      const p = join(root, "public/images/home", n);
      expect(existsSync(p), n).toBe(true);
      total += statSync(p).size;
    }
    expect(total).toBeLessThan(2 * 1024 * 1024);
    const sha = (n: string) => createHash("sha256").update(readFileSync(join(root, "public/images/home", n))).digest("hex").slice(0, 16);
    expect(sha("home-hero-portrait-road.jpg")).toBe(SHA.road);
    expect(sha("home-hero-portrait-hand.jpg")).toBe(SHA.hand);
  });

  it("CSS: B안 규칙은 기존 사진 히어로 700px 규칙 뒤(같은 우선순위에서 덮어써야 함), mission 글자 상한 포함, C·D안 규칙 없음", () => {
    const css = readFileSync(join(root, "src/styles/design.css"), "utf8");
    const old700 = css.indexOf(".ds-hero.ds-hero--photo { padding-block: 3.2rem 4.4rem; }");
    const b = css.indexOf(".ds-hero.ds-hero--portrait {");
    expect(old700).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(old700);
    expect(css).toContain('.ds-main .ds-hero--portrait h1 [lang="en"] { font-size: min(1em, 15vw); }');
    expect(css).toContain(".ds-hero-portrait-grid { display: flex; flex-wrap: wrap;");
    expect(css).not.toMatch(/ds-hero--split|ds-hero--editorial/);
    expect(css).toContain(".ds-hero-photo-media img {"); // 옛 규칙은 지우지 않음(시안 8-3)
  });
});

const SHA = { road: "9f22bece7d2d0b3d", hand: "7b7baee86e199c27" };
