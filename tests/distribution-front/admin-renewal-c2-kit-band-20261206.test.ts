import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 관리자 리뉴얼 C안 2차(주인님 12-06): 자동화 키트 화면 위 얇은 띠. 키트 본문은 그대로(12-04). */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("키트 화면 위 얇은 띠", () => {
  it("공용 키트 틀이 키트 위에 띠를 얹는다", () => {
    const layout = src("src/app/admin/automation/layout.tsx");
    expect(layout).toContain('import { KitPhotoBand } from "@/components/admin/kit-photo-band";');
    expect(layout).toMatch(/<KitPhotoBand \/>\s*\{children\}/);
  });
  it("띠에는 h1·구역 표시가 없고(키트 제목 하나 유지) 사진은 꾸밈(alt 빈칸)", () => {
    const band = src("src/components/admin/kit-photo-band.tsx");
    expect(band).not.toMatch(/<h1|<section|aria-labelledby/);
    expect(band).toContain('alt=""');
    expect(band).toContain("PHOTO_CREDITS.band");
    expect(band).toContain('["/admin/automation/threads", "쓰레드 자동화"]');
    expect(band).toContain('["/admin/automation/instagram", "인스타 자동화"]');
    expect(band).toContain('["/admin/automation/blog", "블로그 자동화"]');
  });
  it("768px 미만은 숨기고, 출처는 남색 바탕, 고대비에서 글자색 CanvasText", () => {
    const css = src("src/styles/design.css");
    expect(css).toContain(".ds-admin-band--kit { display: none; }");
    expect(css).toContain("@media (width >= 48rem) { .ds-admin-band--kit { display: block; } }");
    expect(css).toContain(".ds-admin-band--kit .ds-admin-band-credit { width: fit-content; max-width: 100%; margin: .5rem 0 0 auto; padding: .1rem .5rem; border-radius: 6px; background: rgba(7, 17, 31, .78);");
    expect(css).toContain(".ds-admin-band--kit :is(.ds-admin-band-kicker, .ds-admin-band-title, .ds-admin-band-credit) { color: CanvasText; background: Canvas; }");
  });
  it("키트 layout 세 파일은 바뀌지 않는다(띠 import 없음)", () => {
    for (const k of ["threads", "instagram", "blog"]) expect(src(`src/app/admin/automation/${k}/layout.tsx`)).not.toContain("KitPhotoBand");
  });
});
