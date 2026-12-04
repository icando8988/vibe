/**
 * 인스타 설정 화면 API 키 칸 바로가기 단추 묶음 넘침 보완(운영 66화면×6폭 훑기에서 390px 67px 발견).
 * 키트 마크업은 그대로 두고 CSS 한 묶음으로 shrink-0만 풀었다. 실제 넘침 0은 ego 측정으로 확인.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/app/admin/automation/instagram/kit-instagram.css", "utf8");
const ROW = "src/components/kit-instagram/settings/ApiKeyRow.tsx";
const CLASS = "flex flex-wrap items-center gap-1.5 shrink-0";

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return tsxFiles(p);
    return p.endsWith(".tsx") ? [p.split("\\").join("/")] : [];
  });
}

describe("인스타 설정 키 칸 단추 묶음 줄바꿈", () => {
  it("단추 묶음 선택자에 flex-shrink: 1·min-width: 0을 준다", () => {
    expect(css).toMatch(/\.kit-instagram main \.flex\.flex-wrap\.items-center\.gap-1\\.5\.shrink-0 \{\s*flex-shrink: 1;\s*min-width: 0;\s*\}/);
  });
  it("이 클래스 묶음은 키 칸(ApiKeyRow) 한 곳에만 있다", () => {
    const files = [...tsxFiles("src/app/admin/automation/instagram"), ...tsxFiles("src/components/kit-instagram")];
    expect(files.filter((f) => readFileSync(f, "utf8").includes(CLASS))).toEqual([ROW]);
  });
  it("키트 마크업은 그대로다(단추 셋)", () => {
    const row = readFileSync(ROW, "utf8");
    expect(row).toContain(`<div className="${CLASS}">`);
    for (const t of ['className="btn-create-key"', 'className="btn-platform-signup"', "📖 발급 방법"]) expect(row).toContain(t);
  });
});
