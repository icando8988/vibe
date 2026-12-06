import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 관리자 리뉴얼 C안 2차(주인님 12-06)의 자동화 키트 위 얇은 띠는 같은 날 주인님 직접 지시("상단 이미지 삭제하고 바로 프로그램 아랫쪽에 붙여")로 뺐다.
 * design.css의 띠 규칙(.ds-admin-band--kit)은 Design이 지웠다(DESIGN-KIT-BAND-CSS-CLEANUP, 시험 tests/design/kit-band-css-cleanup-20261206.test.ts).
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("자동화 키트 화면 위 사진 띠 없음(12-06 주인님)", () => {
  it("공용 키트 틀은 띠 없이 키트만 그린다", () => {
    const layout = src("src/app/admin/automation/layout.tsx");
    expect(layout).not.toContain("KitPhotoBand");
    expect(layout).not.toContain("kit-photo-band");
    expect(layout).toContain("return <>{children}</>;");
  });
  it("띠 부품 파일은 지웠고 어디서도 가져다 쓰지 않는다", () => {
    expect(existsSync(join(process.cwd(), "src/components/admin/kit-photo-band.tsx"))).toBe(false);
  });
  it("키트 layout 세 파일에도 띠가 없다", () => {
    for (const k of ["threads", "instagram", "blog"]) expect(src(`src/app/admin/automation/${k}/layout.tsx`)).not.toContain("KitPhotoBand");
  });
  it("다른 관리자 화면의 띠(admin-photo-band)는 그대로 있다", () => {
    expect(existsSync(join(process.cwd(), "src/components/admin/admin-photo-band.tsx"))).toBe(true);
  });
});
