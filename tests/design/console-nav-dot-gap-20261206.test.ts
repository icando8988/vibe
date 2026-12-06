import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 콘텐츠 배포 왼쪽 메뉴: flex 링크 안 DotText 조각 사이 간격(가운뎃점 뒤 빈칸처럼 보임) 없애기(Design 12-06 운영 재측정). */
describe("콘솔 메뉴 가운뎃점 간격", () => {
  const shell = readFileSync(join(process.cwd(), "src/components/distribution-console/console-shell.tsx"), "utf8");
  it("메뉴 글자는 span 하나 안에 DotText(링크의 flex 칸은 표시 글자 하나·글자 덩어리 하나)", () => {
    expect(shell).toContain('<span className="dc-nav-text"><DotText text={item.label} /></span>');
    expect(shell).not.toMatch(/<\/span>\n\s*<DotText text=\{item\.label\} \/>/);
  });
});
