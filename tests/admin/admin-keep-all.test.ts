/**
 * FRONT-ADMIN-KEEPALL(Claude-master msg_977bb63e4252·msg_738406840c21): 관리자 화면 낱말 단위 줄바꿈 시험.
 * - 관리자 화면은 공개 화면용 ds-main--keep-all(제목·단추 크기 바꿈) 대신 ds-main--admin-words.
 * - 칸 이름 줄(탭·메뉴·표 머리)에는 overflow-wrap:anywhere를 쓰지 않는다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PageMain } from "@/app/_components/page-main";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const main = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(PageMain, { title: "제목", ...props } as never, "본문")).match(/<main [^>]*>/)?.[0] ?? "";

describe("PageMain adminWords", () => {
  it("adminWords면 ds-main ds-main--admin-words, 기본은 ds-main", () => {
    expect(main({ adminWords: true })).toContain('class="ds-main ds-main--admin-words"');
    expect(main({})).toContain('class="ds-main"');
  });
  it("keepAll이 먼저(공개 화면 그대로)", () => {
    expect(main({ keepAll: true, adminWords: true })).toContain('class="ds-main ds-main--keep-all"');
  });
});

describe("적용한 관리자 화면", () => {
  it("자료실 목록·한 건·올리기·관문은 adminWords", () => {
    expect(src("src/app/admin/library/page.tsx").match(/adminWords/g)?.length).toBe(2);
    expect(src("src/app/admin/library/[id]/page.tsx").match(/adminWords/g)?.length).toBe(2);
    expect(src("src/app/admin/library/upload/page.tsx")).toContain("adminWords");
    expect(src("src/components/library/gate.tsx").match(/adminWords/g)?.length).toBe(2);
  });
  it("참여 첫 화면·하위 화면 본문은 ds-pp-page", () => {
    expect(src("src/app/admin/participation/page.tsx")).toContain('<div className="ds-pp-page">');
    expect(src("src/app/admin/participation/_view/shell.tsx")).toContain('<PageMain title={title} band={PARTICIPATION_BAND}><div className="ds-pp-page">{body}</div></PageMain>');
  });
  it("관리자 화면은 공개용 keepAll을 새로 쓰지 않음(자료실·참여)", () => {
    for (const p of ["src/app/admin/library/page.tsx", "src/app/admin/library/[id]/page.tsx", "src/app/admin/library/upload/page.tsx", "src/app/admin/participation/page.tsx", "src/app/admin/participation/_view/shell.tsx"]) expect(src(p)).not.toMatch(/\bkeepAll\b/);
  });
});

describe("CSS 규칙", () => {
  const css = src("src/styles/design.css");
  it("관리자 낱말 묶음과 사진 띠 글은 keep-all + break-word", () => {
    expect(css).toContain(".ds-main--admin-words { word-break: keep-all; overflow-wrap: break-word; }");
    expect(css).toContain(".ds-admin-band-inner { word-break: keep-all; overflow-wrap: break-word; }");
  });
  it("anywhere는 태그·파일 형식 목록에만, 칸 이름 줄(탭·보기 바꾸기)은 줄바꿈", () => {
    const any = [...css.matchAll(/^\.ds-main--admin-words[^{]*\{[^}]*anywhere[^}]*\}/gm)].map((m) => m[0]);
    expect(any).toEqual([".ds-main--admin-words :is(.ds-lib-tags, .ds-lib-drop-rule) { overflow-wrap: anywhere; }"]);
    expect(css).toContain(".ds-main--admin-words :is(.ds-lib-tabs, .ds-lib-view) { flex-wrap: wrap; }");
    expect(css).not.toMatch(/\.ds-admin-band-inner\s*\{[^}]*anywhere/);
  });
  it("양식·끌어 놓기 칸 열은 칸 폭을 넘지 않음, 미달 상자·끌어 놓기 칸·참여 안내 상자 여백은 좁은 폭에서 줄어듦", () => {
    expect(css).toContain(".ds-main--admin-words :is(.ds-editor-fields, .ds-lib-drop) { grid-template-columns: minmax(0, 1fr); }");
    expect(css).toContain(".ds-main--admin-words .ds-lib-drop { padding-inline: min(1rem, 4%); }");
    expect(css).toMatch(/\.ds-pp-shortfall \{[^}]*padding: 1rem min\(1\.1rem, 5%\)/);
    expect(css).toContain(".ds-pp-page .ds-notice { padding-inline: min(1.6rem, 5%); }");
  });
});

describe("훈련 화면 따옴표 줄머리", () => {
  it("‘확인 중’으로·‘확인 중’이는 닫는 따옴표가 줄머리로 떨어지지 않게 묶음", () => {
    const t = src("src/app/admin/training/_view/training-admin-view.tsx");
    expect(t).toContain('&lsquo;확인 <span className="ds-nowrap">중&rsquo;으로</span> 보입니다.');
    expect(t).toContain('&lsquo;확인 <span className="ds-nowrap">중&rsquo;이</span> 됩니다.');
  });
});
