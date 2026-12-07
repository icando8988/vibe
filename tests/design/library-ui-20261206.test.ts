import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ADMIN_MENU } from "@/components/admin/admin-menu-links";
import { LibraryCard, LibraryTable } from "@/components/library/library-items";
import { LIBRARY_ALLOWED_EXT, TAB_OPTIONS, daysLeft, formatBytes, formatDate, formatDateTime } from "@/components/library/format";
import type { LibraryItem } from "@/server/library/core";

vi.mock("server-only", () => ({}));
vi.mock("@/app/admin/library/actions", () => ({ restoreLibraryItemAction: vi.fn(), purgeLibraryItemAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/admin/library" }));

/** 자료실 화면(주인님 12-06 시안 승인 DESIGN-LIBRARY-UI-ON-EBEEA96E → 구현 DESIGN-LIBRARY-UI-IMPL-ON-EBEEA96E). */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const item = (over: Partial<LibraryItem> = {}): LibraryItem => ({
  id: "x1", section: "reference", refKind: "trip_photo", title: "몽골 초원 노을", description: "", tags: ["몽골", "초원"],
  originalName: "a.jpg", ext: "jpg", kind: "image", mimeType: "image/jpeg", byteSize: 23_552, width: 1920, height: 275,
  hasThumb: true, thumbUrl: "https://example.test/t.webp", uploadedBy: { id: "u", name: "원더풀" },
  createdAt: "2026-12-05T15:30:00Z", updatedAt: "2026-12-05T15:30:00Z", deletedAt: null, purgeAt: null, ...over,
});

describe("상단 메뉴", () => {
  it("자료실은 개발 문서 바로 앞", () => {
    const labels = ADMIN_MENU.map((m) => m.label);
    expect(labels.indexOf("자료실") + 1).toBe(labels.indexOf("개발 문서"));
    expect(ADMIN_MENU.find((m) => m.label === "자료실")?.href).toBe("/admin/library");
  });
});

describe("목록 화면", () => {
  const page = src("src/app/admin/library/page.tsx");
  it("기본 탭은 전체, 탭 넷(전체·일반·레퍼런스·휴지통)", () => {
    expect(TAB_OPTIONS.map((t) => t.label)).toEqual(["전체", "일반", "레퍼런스", "휴지통"]);
    expect(page).toContain('pick(s.tab, TAB_OPTIONS, "all")');
  });
  it("카드·표 보기 바꾸기(주소 조건 view=table, 기본 카드)", () => {
    expect(page).toContain('aria-label="보기 방식"');
    expect(page).toContain('const view = s.view === "table" ? "table" : "grid";');
  });
  it("상단 메뉴 첫 화면이라 사진 띠, 올리기·상세는 띠 없음", () => {
    expect(page).toContain("band={LIBRARY_BAND}");
    expect(src("src/app/admin/library/upload/page.tsx")).not.toContain("band=");
    expect(src("src/app/admin/library/[id]/page.tsx")).not.toContain("band=");
  });
  it("사용량 막대는 meter, 거르기는 GET 양식(스크립트 없이)", () => {
    expect(page).toContain('role="meter"');
    expect(page).toContain('<form className="ds-lib-tools" role="search" action="/admin/library" method="get">');
  });
});

describe("카드·표", () => {
  it("카드: 상세 링크, 꾸밈 그림 alt 빈칸, 형식·크기·날짜(서울), 태그 거르기 링크", () => {
    const h = renderToStaticMarkup(createElement("ul", null, createElement(LibraryCard, { item: item(), tagHref: (t: string) => `/admin/library?tag=${t}` })));
    expect(h).toContain('href="/admin/library/x1"');
    expect(h).toContain('<img src="https://example.test/t.webp" alt=""');
    expect(h).toContain("JPG");
    expect(h).toContain("23 KB ·");
    expect(h).toContain("2026-12-06");
    expect(h).toContain('href="/admin/library?tag=몽골"');
  });
  it("미리보기 없는 자료는 기호+확장자, 휴지통이면 남은 날·되살리기·영구 삭제", () => {
    const h = renderToStaticMarkup(createElement("ul", null, createElement(LibraryCard, { item: item({ thumbUrl: null, ext: "gpx", kind: "map", deletedAt: "2026-12-01T00:00:00Z", purgeAt: "2099-01-01T00:00:00Z" }), tagHref: () => "#" })));
    expect(h).toContain("ds-lib-thumb--icon");
    expect(h).toContain("GPX");
    expect(h).toContain("일 뒤 자동 삭제");
    expect(h).toContain("되살리기");
    expect(h).toContain("영구 삭제");
  });
  it("표: 제목 칸은 행 머리(th scope=row), 좁은 폭은 표 칸만 옆으로(region tabindex)", () => {
    const h = renderToStaticMarkup(createElement(LibraryTable, { items: [item()], tagHref: () => "#" }));
    expect(h).toContain('<div class="ds-lib-table-wrap" role="region" aria-label="자료 표" tabindex="0">');
    expect(h).toContain('<th scope="row"><a href="/admin/library/x1">몽골 초원 노을</a></th>');
  });
});

describe("표기 도우미", () => {
  it("크기·날짜(서울 시간)·남은 날", () => {
    expect([formatBytes(512), formatBytes(23_552), formatBytes(1_258_291), formatBytes(51_065_651)]).toEqual(["512 B", "23 KB", "1.2 MB", "49 MB"]);
    expect(formatDate("2026-12-05T15:30:00Z")).toBe("2026-12-06");
    expect(formatDateTime("2026-12-05T15:30:00Z")).toBe("2026-12-06 00:30");
    expect(daysLeft("2026-12-31T00:00:00Z", Date.parse("2026-12-06T00:00:00Z"))).toBe(25);
    expect(daysLeft("2026-12-01T00:00:00Z", Date.parse("2026-12-06T00:00:00Z"))).toBe(0);
  });
  it("허용 형식은 Backend 한도(msg_e0327f41e581, 음악·영상 6개는 BE-LIBRARY-FIX 2026-12-07)와 같다", () => {
    expect([...LIBRARY_ALLOWED_EXT].sort()).toEqual(["docx", "geojson", "gpx", "heic", "hwp", "jpeg", "jpg", "kml", "kmz", "m4a", "md", "mov", "mp3", "mp4", "pdf", "png", "pptx", "txt", "wav", "webm", "webp", "xlsx", "zip"]);
  });
});

describe("올리기·상세", () => {
  it("올리기: 끌어 놓기·파일별 progressbar·실패 이유·빼기 단추 44px", () => {
    const f = src("src/components/library/upload-form.tsx");
    expect(f).toContain("onDrop=");
    expect(f).toContain('role="progressbar"');
    expect(f).toContain("실패: {LIBRARY_ERROR_TEXT[");
    expect(src("src/styles/design.css")).toContain(".ds-lib-q-x { grid-area: x; width: 44px; height: 44px;");
  });
  it("상세: 휴지통 30일 안내, 영구 삭제는 같은 자리 두 번 누르기(확인 창 없음)", () => {
    expect(src("src/app/admin/library/[id]/page.tsx")).toContain("휴지통에서 30일 동안 되살릴 수 있고");
    const t = src("src/components/library/trash-actions.tsx");
    expect(t).toContain("정말 영구 삭제");
    expect(t).not.toMatch(/window\.confirm|confirm\(/);
  });
});

describe("꾸밈 규칙", () => {
  const css = src("src/styles/design.css");
  it("목록 들여쓰기 지우기·좁은 폭 탭 네 칸·고대비", () => {
    expect(css).toContain(".app-prose :is(.ds-lib-grid, .ds-lib-tags, .ds-lib-queue) { margin: 0; padding: 0; list-style: none; }");
    expect(css).toContain(".ds-lib-tabs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); width: 100%; }");
    expect(css).toMatch(/@media \(forced-colors: active\) \{\n {2}\.ds-lib-usage-bar > span, \.ds-lib-q-bar > span \{ background: Highlight; \}/);
  });
});
