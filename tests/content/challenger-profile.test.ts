import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChallengerProfile } from "@/components/challenger-profile";
import { isSameOriginRootPath, PROFILE_SOURCE, visibleProfile, type ChallengerProfileSource } from "@/lib/content/challenger-profile";

// 시험용 가짜 값(실제 인물 정보 아님)
const A = "2026-11-27";
const photo = { value: { src: "/images/test/p.jpg", alt: "시험 사진 설명", width: 1080, height: 1350, credit: "사진 시험" }, approvedAt: A };
const career = (count: string, label: string, approvedAt: string | null = A) => (approvedAt ? { value: { count, label }, approvedAt } : null);
const html = (src: ChallengerProfileSource) => renderToStaticMarkup(createElement(ChallengerProfile, { profile: visibleProfile(src) }));
const visibleText = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("HOME-05 도전자 소개 승인 게이트", () => {
  it("기본 데이터: 주인님 승인(2026-12-02) 닉네임·인용·소개만, 사진·아호·미확인 이력 없음", () => {
    expect(Object.keys(PROFILE_SOURCE).sort()).toEqual(["intro", "name", "quote"]);
    for (const k of ["name", "quote", "intro"] as const) expect(PROFILE_SOURCE[k]?.approvedAt).toBe("2026-12-02");
    const v = visibleProfile();
    expect(v.state).toBe("partial");
    expect(v).toMatchObject({ name: "원더풀", alias: null, photo: null, career: [] });
    const h = html(PROFILE_SOURCE);
    expect(h).toContain('<p class="ds-profile-name">원더풀</p>');
    expect(h).toContain('<blockquote class="ds-profile-quote"><p>내 인생의 선택은 내가 하며 산다</p></blockquote>');
    expect(h).toContain("천 일 동안 하루 38.5km씩 달려 자전거 세계일주를 준비합니다.");
    expect(h).not.toContain("<figure");
    expect(h).not.toContain("달려온 길");
    for (const unverified of ["마라톤", "울트라", "철인", "해파랑", "1959"]) expect(h).not.toContain(unverified);
  });

  it("승인일 없는 항목은 그리지 않는다 — 값만 있어도 통과하지 않음", () => {
    const src = { name: { value: "시험이름", approvedAt: "" }, intro: { value: "소개", approvedAt: "2026-02-30" } } as ChallengerProfileSource;
    expect(visibleProfile(src).state).toBe("none");
    expect(html(src)).toBe("");
  });

  it("일부 승인: 사진·이름·이력 2종만, 미승인 인용·이력은 흔적도 없다", () => {
    const src: ChallengerProfileSource = {
      photo,
      name: { value: "시험이름", approvedAt: A },
      quote: { value: "미승인 인용", approvedAt: "미정" },
      career: [career("30회", "시험 종목 완주"), career("5회", "시험 종목2 완주"), career("3회", "미승인 종목", null)],
    };
    const v = visibleProfile(src);
    expect(v.state).toBe("partial");
    const h = html(src);
    expect(h).not.toContain("미승인");
    expect(h).not.toContain("blockquote");
    expect(h).not.toContain("확인 중");
    expect((h.match(/<li>/g) ?? []).length).toBe(2);
  });

  it("인용·아호는 이름이 승인돼야만 보인다(출처가 이름)", () => {
    const src: ChallengerProfileSource = { photo, alias: { value: "시험아호", approvedAt: A }, quote: { value: "시험 인용", approvedAt: A } };
    const v = visibleProfile(src);
    expect([v.alias, v.quote]).toEqual([null, null]);
    expect(html(src)).not.toContain("시험 인용");
  });

  it("이력이 0개면 '달려온 길' 소제목도 없다", () => {
    const h = html({ photo, name: { value: "시험이름", approvedAt: A } });
    expect(h).not.toContain("달려온 길");
    expect(h).not.toContain("<ul");
  });

  it("전체 승인: 마크업 구조와 읽기 순서(사진 → 이름 → 인용 → 소개 → 이력, 숫자 먼저)", () => {
    const src: ChallengerProfileSource = {
      photo,
      name: { value: "시험이름", approvedAt: A },
      alias: { value: "시험아호", approvedAt: A },
      quote: { value: "시험 인용", approvedAt: A },
      intro: { value: "시험 소개", approvedAt: A },
      career: [career("30회", "시험 종목 완주"), career("770km", "시험 길")],
    };
    expect(visibleProfile(src).state).toBe("full");
    const h = html(src);
    expect(h).toContain('<section class="ds-profile" aria-labelledby="profile-heading">');
    expect(h).toContain('<h2 id="profile-heading" class="ds-visually-hidden">도전자</h2>');
    expect(h).toContain('alt="시험 사진 설명"');
    expect(h).toContain("<figcaption>사진 시험</figcaption>");
    expect(h).toContain('<ul class="ds-career" aria-labelledby="career">');
    expect(h).toContain("<li><strong>30회</strong> <span>시험 종목 완주</span></li>");
    const t = visibleText(h);
    const order = ["시험이름", "시험아호", "시험 인용", "시험 소개", "달려온 길", "30회 시험 종목 완주", "770km 시험 길"].map((s) => t.indexOf(s));
    expect(order.every((i, k) => i >= 0 && (k === 0 || i > (order[k - 1] ?? Infinity)))).toBe(true);
    expect(h.indexOf("<figure")).toBeLessThan(h.indexOf("ds-profile-name"));
  });

  it("alt 없는 사진·외부 주소 사진은 승인돼도 내보내지 않는다", () => {
    expect(visibleProfile({ photo: { value: { ...photo.value, alt: " " }, approvedAt: A } }).photo).toBeNull();
    expect(visibleProfile({ photo: { value: { ...photo.value, src: "https://example.com/p.jpg" }, approvedAt: A } }).photo).toBeNull();
  });

  it("사진 경로: 같은 출처의 루트 상대 경로만 허용(정상·경계)", () => {
    for (const ok of ["/images/home/a.jpg", "/images/%EC%82%AC%EC%A7%84.jpg", "/a/b-c_d.webp", "/images/a.jpg?v=2"]) expect(isSameOriginRootPath(ok)).toBe(true);
    const bad = [
      "//evil.example/a.jpg", "/\\evil.example/a.jpg", "\\evil.example/a.jpg", "/images\\a.jpg",
      "https://example.com/a.jpg", "http://localhost/a.jpg", "data:image/png;base64,AAAA", "javascript:alert(1)",
      "images/a.jpg", "./a.jpg", "", " /images/a.jpg", "/images/a.jpg ", "/images/\ta.jpg", "/images/\na.jpg",
      "/%2fevil.example/a.jpg", "/%5cevil.example/a.jpg", "/..//evil.example/a.jpg", "/%2e%2e//evil.example/a.jpg", "/images/../a.jpg",
    ];
    for (const b of bad) expect([b, isSameOriginRootPath(b)]).toEqual([b, false]);
    for (const b of [null, undefined, 1, {}]) expect(isSameOriginRootPath(b)).toBe(false);
    expect(visibleProfile({ photo: { value: { ...photo.value, src: "//evil.example/a.jpg" }, approvedAt: A } }).photo).toBeNull();
    expect(visibleProfile({ photo: { value: { ...photo.value, src: "/\\evil.example/a.jpg" }, approvedAt: A } }).photo).toBeNull();
    expect(visibleProfile({ photo }).photo?.src).toBe("/images/test/p.jpg");
  });

  // RUN-PROFILE-GATE-R3: Tester 변이 미검출 4종(N1)과 치수 검증
  it("사진도 승인일이 유효해야 한다 — 값이 완전해도 승인일이 없거나 틀리면 내보내지 않음", () => {
    for (const approvedAt of ["", "미정", "2026-02-30"]) {
      expect(visibleProfile({ photo: { value: photo.value, approvedAt } }).photo).toBeNull();
    }
  });

  it("사진 치수는 양의 안전 정수만 허용한다", () => {
    const withSize = (width: unknown, height: unknown) =>
      visibleProfile({ photo: { value: { ...photo.value, width, height } as typeof photo.value, approvedAt: A } }).photo;
    for (const bad of [0, -1, 0.5, Infinity, -Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, "800", null, undefined]) {
      expect([bad, withSize(bad, 1350)]).toEqual([bad, null]);
      expect([bad, withSize(1080, bad)]).toEqual([bad, null]);
    }
    expect(withSize(1, 1)).toMatchObject({ width: 1, height: 1 });
  });

  it("이력은 승인일 값까지 검사한다 — null이 아니어도 틀린 승인일이면 빠진다", () => {
    const src: ChallengerProfileSource = {
      name: { value: "시험이름", approvedAt: A },
      career: [career("30회", "승인 이력"), { value: { count: "3회", label: "틀린 승인일 이력" }, approvedAt: "미정" }, { value: { count: "1회", label: "빈 승인일 이력" }, approvedAt: "" }],
    };
    expect(visibleProfile(src).career).toEqual([{ count: "30회", label: "승인 이력" }]);
    expect(html(src)).not.toContain("승인일 이력");
  });

  it("사진이 없으면 다른 항목이 모두 승인돼도 full이 아니다", () => {
    const src: ChallengerProfileSource = { name: { value: "시험이름", approvedAt: A }, intro: { value: "시험 소개", approvedAt: A } };
    expect(visibleProfile(src).state).toBe("partial");
  });
});
