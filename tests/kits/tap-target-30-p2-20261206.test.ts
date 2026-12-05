import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 작은 단추 2차(2026-12-06): 인스타 설정 화면 키 발급·가입·발급 방법 바로가기를 640px 미만에서 44px로. 넓은 화면은 키트 그대로. */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("인스타 설정 바로가기 44px(640 미만)", () => {
  it("키 발급·가입 단추 규칙은 640 미만 미디어 질의 안에만", () => {
    const css = src("src/app/admin/automation/instagram/kit-instagram.css");
    expect(css).toContain("@media (width < 40rem) {\n  .kit-instagram .btn-create-key,\n  .kit-instagram .btn-platform-signup {\n    min-height: 44px;\n    padding-inline: 12px;\n  }\n}");
    expect(css).toContain("  padding: 4px 10px;\n  font-size: 11px;\n  font-weight: 700;");
  });
  it("발급 방법 링크는 max-sm에서만 44px", () => {
    const row = src("src/components/kit-instagram/settings/ApiKeyRow.tsx");
    expect(row).toContain("px-2 py-1 text-xs font-semibold text-pink-300 hover:bg-pink-500/10 hover:text-pink-200 transition-colors max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px] max-sm:px-3");
  });
});
