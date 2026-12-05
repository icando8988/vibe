import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 키트 링크 밑줄·파랑 없애기(IT12master msg_3116c0af0f8b, 주인님 '삭제해').
 * 원인: 키트 감싸개는 .ds-main 밖이고, 사이트 kit-tailwind.css에 preflight가 없어 브라우저 기본 링크 모양(파랑·밑줄)이 남았다.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("키트 링크 초기화", () => {
  const shell = read("src/app/admin/automation/kit-shell.css");
  it("세 키트 감싸개 안 링크는 글자색·밑줄을 물려받는다(원본 preflight와 같음)", () => {
    expect(shell).toMatch(/:where\(\.kit-blog, \.kit-instagram, \.kit-threads\) a \{\n {2}color: inherit;\n {2}text-decoration: inherit;\n\}/);
  });
  it("특이도 0을 지킨다 — 감싸개를 :where 밖에 두면 키트의 underline·text-* 클래스를 이겨 버린다", () => {
    expect(shell).not.toMatch(/(^|\n)\.kit-(blog|instagram|threads)[^{]* a\s*\{/);
  });
  it("공용 틀이 세 키트 모두에 이 파일을 불러온다", () => {
    expect(read("src/app/admin/automation/layout.tsx")).toContain('import "./kit-shell.css";');
  });
  it("키트 Tailwind는 층 없이 불러온다(층 안이면 초기화 규칙과 승부가 특이도로 나지 않음)", () => {
    const tw = read("src/app/admin/automation/kit-tailwind.css");
    expect(tw).toContain('@import "tailwindcss/utilities.css" source(none);');
    expect(tw).not.toMatch(/@import "tailwindcss\/utilities\.css"[^;]*layer\(/);
  });
  it("사이트 링크 규칙(design.css)은 그대로 — 키트 밖 링크 색·밑줄 변경 없음", () => {
    expect(read("src/styles/design.css")).toContain(".ds-main a, .ds-header a, .ds-footer a { color: var(--ds-blue-dark); text-underline-offset: .25em; }");
  });
});
