import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 인스타 설정 'API 키 등록 및 연동' 중복 정리(2026-12-06 주인님 직접 지시):
 * "위에 하나만 남겨 아래 쪽 박스 내 중복 내용 삭제해"(둘 다) + "(config_id) 이 텍스트를 삭제하라는 거야".
 * 키 저장·연결 동작과 provider 이름(unified_config_id)은 그대로, 보이는 글과 바로가기 줄만.
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const P = "src/app/admin/automation/instagram/settings/page.tsx";

describe("인스타 설정 중복 정리", () => {
  it("📘 Facebook 앱 ID·시크릿 코드 소제목·안내 줄 없음", () => {
    const s = src(P);
    expect(s).not.toContain("📘 Facebook 앱 ID·시크릿 코드");
    expect(s).not.toContain("기본 설정의 <b>앱 ID</b>와");
    expect(s).toContain("본인 소유 Meta 앱의 키를 등록합니다.");
    expect(s).toContain("→ 아래 &quot;API 키 등록 및 연동&quot; 칸");
  });
  it("바로가기 줄은 첫 상자(앱 ID)에만: 시크릿·통합 로그인 상자는 hideLinks", () => {
    const s = src(P);
    expect(s).toContain("FACEBOOK_PROVIDERS.map((provider, i) => (");
    expect(s).toContain("hideLinks={i > 0}");
    const u = s.slice(s.indexOf("UNIFIED_PROVIDERS.map("));
    expect(u.slice(0, u.indexOf("/>"))).toContain("hideLinks");
  });
  it("ApiKeyRow hideLinks는 선택(기본 false), 켜면 바로가기 묶음 전체 숨김", () => {
    const r = src("src/components/kit-instagram/settings/ApiKeyRow.tsx");
    expect(r).toContain("hideLinks?: boolean;");
    expect(r).toContain("hideLinks = false,");
    expect(r).toContain('{!hideLinks && (\n        <div className="flex flex-wrap items-center gap-1.5 shrink-0">');
  });
  it("상자 제목에서 (config_id) 글자 없음, 키 이름은 그대로", () => {
    const l = src("src/server/kit-instagram/lib/apiKeyLabels.ts");
    expect(l).toContain('unified_config_id: "통합 로그인 구성 ID",');
    expect(l).not.toContain("(config_id)");
    // 키 이름·저장 쪽은 그대로: 화면 목록·사이트 키 저장소 이름
    expect(src(P)).toContain('const UNIFIED_PROVIDERS: ApiKeyProvider[] = ["unified_config_id"];');
    expect(src("src/server/distribution/api-keys/core.ts")).toContain('instagram_unified_config_id: { label: "인스타 통합 로그인 구성 ID"');
    expect(l.match(/^  [a-z_]+:/gm)?.length).toBe(11);
  });
});
