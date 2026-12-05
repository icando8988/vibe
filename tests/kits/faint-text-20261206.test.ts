import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 흐린 글자(2026-12-06, Front 점검 FRONT-KITS-MOBILE-AUDIT-20261205 3순위): 글자 대비 4.5(큰 글자 3) 미만을 색 한 단계씩 짙게.
 * 어두운 바탕 slate-500→400, 흰 바탕 slate-400→500·emerald-600→700·amber-600→700. 글·크기·배치는 키트 그대로.
 * 제외: 꺼진 선택지(SchedulerModePicker, 쓸 수 없는 단추는 대비 기준 밖), 글쓰기 머리 사이의 꾸밈 구분선 '|'.
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const A = "src/app/admin/automation/";

describe("인스타 어두운 바탕", () => {
  it("카드뉴스 단계 배지·삭제 안내", () => {
    const s = src(A + "instagram/cardnews/page.tsx");
    expect(s).toContain('className="text-[10px] font-bold text-slate-400 uppercase">{item.step}</span>');
    expect(s).toContain('<p className="mt-4 text-[11px] text-slate-400">');
  });
  it("대시보드 빈 예약·게시글 빈 목록", () => {
    expect(src(A + "instagram/dashboard/page.tsx")).toContain('<div className="p-8 text-center text-xs text-slate-400">');
    expect(src(A + "instagram/posts/page.tsx")).toContain('<p className="mt-1.5 text-slate-400">새 게시글을 작성하고');
  });
});

describe("블로그 흰 바탕", () => {
  it("매뉴얼 초록·주황 글자", () => {
    const s = src(A + "blog/guide/page.tsx");
    expect(s).toContain("font-black text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full");
    expect(s).toContain("text-[11px] font-semibold text-emerald-700\">");
    expect(s).toContain('className="p-4 font-bold text-emerald-700 bg-emerald-50/30">이미지 엔진</td>');
    expect(s).toContain('<div className="text-base font-black text-emerald-700 mb-1">04.');
    expect(s).toContain('<div className="text-base font-black text-amber-700 mb-1">05.');
    expect(s).toContain('<span className="text-slate-500 font-bold text-base shrink-0">');
  });
  it("글쓰기 키워드 안내·추천 주제·나노바나나", () => {
    const s = src(A + "blog/write/ai-form/page.tsx");
    expect(s).toContain('<span className="text-[11px] font-normal text-slate-500">네이버/구글 검색 최적화 반영</span>');
    expect(s).toContain('<span className="text-[11px] font-bold text-slate-500">💡 추천 주제:</span>');
    expect(s).toContain('<span className="text-[11px] font-semibold text-emerald-700">Google 나노바나나</span>');
  });
  it("블로그 옆 메뉴(1440)", () => {
    const s = src(A + "blog/_components/BlogSidebar.tsx");
    expect(s).not.toMatch(/["'`\s]text-slate-400["'`\s]/);
    expect(s).toContain(': "bg-slate-100 text-slate-600 group-hover:bg-slate-200"');
    expect(s).toContain('<p className="text-[11px] text-slate-600 truncate mt-0.5">{item.description}</p>');
  });
});

describe("쓰레드·인스타 어두운 바탕 추가", () => {
  it("쓰레드 옆 메뉴 소제목 넷", () => {
    const s = src("src/kits/threads/components/layout/Sidebar.tsx");
    expect(s.split("uppercase tracking-wider text-neutral-400").length - 1).toBe(4);
    expect(s).not.toContain("uppercase tracking-wider text-neutral-500");
  });
  it("카드뉴스 빈 목록", () => {
    expect(src(A + "instagram/cardnews/page.tsx")).toContain('<p className="text-xs text-slate-400">지금 바로 첫 번째 카드뉴스를 만들어보세요!</p>');
  });
});
