import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// 관리 화면 본문은 좁은 폭에서 낱말 가운데가 끊기지 않게 낱말 단위 줄바꿈을 켠다(통합 r3·r4·r5 측정).
describe("관리 화면 낱말 단위 줄바꿈", () => {
  it.each([
    ["src/app/admin/page.tsx", '<PageMain title="관리 홈" keepAll>'],
    ["src/app/admin/roles/page.tsx", '<PageMain title="관리자 권한 승인" keepAll>'],
    ["src/app/admin/profile/page.tsx", '<PageMain title="관리자 정보" keepAll>'],
  ])("%s 본 화면", (file, tag) => {
    expect(readFileSync(join(process.cwd(), file), "utf8")).toContain(tag);
  });
});
