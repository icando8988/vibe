// 인스타 통합 로그인 화면(IT12master msg_24705370bdf1, Backend 이름 msg_e0f029befe0c, 2026-12-05).
// 이름(unified_login·unified_config_id·instagram_unified_config_id·UNIFIED_REDIRECT_NEW)은 Backend가 고정한 값.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KEY_SECTIONS, SECRET_KEY_PROVIDERS } from "@/app/admin/distribution/connections/api-key-model";

const read = (p: string) => readFileSync(p, "utf8");
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const SETTINGS = code(read("src/app/admin/automation/instagram/settings/page.tsx"));
const GUIDE = code(read("src/app/admin/automation/instagram/guide/page.tsx"));
const SELECT = code(read("src/app/admin/automation/instagram/accounts/select/page.tsx"));

describe("인스타 통합 로그인 — 설정 화면", () => {
  it("Facebook 연결 단추와 통합 로그인 단추(Instagram 로그인 방식은 12-06 삭제)", () => {
    expect(SETTINGS).toContain('<input type="hidden" name="method" value="facebook_login" />');
    expect(SETTINGS).not.toContain('value="instagram_login"');
    expect(SETTINGS.match(/name="method" value="unified_login"/g)).toHaveLength(1);
    expect(SETTINGS).toContain("통합 로그인으로 연결하기");
  });

  it("단추 보이기 조건 = 앱 ID·시크릿(기존 조건) + 구성 ID", () => {
    expect(SETTINGS).toContain('const hasUnifiedKeys = hasMetaKeys && keyMap.has("unified_config_id");');
    expect(SETTINGS).toMatch(/\{hasUnifiedKeys \? \(\s*<div className="space-y-1\.5" data-unified-connect>/);
  });

  it("구성 ID 칸은 공통 키 줄(ApiKeyRow) — 전체 표시 기능을 따로 만들지 않는다", () => {
    expect(SETTINGS).toContain('const UNIFIED_PROVIDERS: ApiKeyProvider[] = ["unified_config_id"];');
    expect(SETTINGS).toMatch(/UNIFIED_PROVIDERS\.map\(\(provider\) => \(\s*<ApiKeyRow/);
    expect(SETTINGS).not.toMatch(/keyMap\.get\("unified_config_id"\)/);
  });

  it("리디렉션 주소는 실제 콜백 상수만 쓴다(글자 주소 없음)", () => {
    for (const src of [SETTINGS, GUIDE]) {
      expect(src).toContain("UNIFIED_REDIRECT_NEW");
      expect(src).not.toContain("/callback/unified");
    }
  });

  it("구성 권한은 Backend 상수(UNIFIED_LOGIN_PUBLISH_SCOPES)를 그대로 그린다", () => {
    expect(SETTINGS).toContain("UNIFIED_LOGIN_PUBLISH_SCOPES.map((scope)");
    expect(GUIDE).toContain('UNIFIED_LOGIN_PUBLISH_SCOPES.join("·")');
    expect(SETTINGS).not.toMatch(/>instagram_content_publish</);
  });

  it("안내: 메뉴 경로·config_id·앱 ID 칸", () => {
    expect(SETTINGS).toContain("이용 사례 › 맞춤 설정 › API setup with Unified login › 새로운 구성 만들기 › 리디렉션 URL");
    expect(SETTINGS).toContain("config_id");
    expect(SETTINGS).toContain("· 통합 로그인 방식: Facebook 페이지 방식과 같은 <b>앱 ID·앱 시크릿 코드</b>");
    expect(SETTINGS).toContain('unified_login: "통합 로그인"');
  });
});

describe("인스타 통합 로그인 — 매뉴얼·선택 화면·연결 화면", () => {
  it("매뉴얼 경로 B(Instagram 로그인 경로 삭제 뒤 두 가지)", () => {
    expect(GUIDE).toContain("🔗 경로 B. 통합 로그인 방식");
    expect(GUIDE).toContain("두 가지 경로 중 1개만");
    expect(GUIDE).toContain("API setup with Unified login");
  });

  it("선택 화면: 통합 로그인 후보는 페이지 줄 대신 '통합 로그인(페이지 없음)'", () => {
    expect(SELECT).toContain('const unified = pending.authMethod === "unified_login";');
    expect(SELECT).toContain('unified || !c.pageName ? "통합 로그인(페이지 없음)"');
    expect(SELECT).toContain("openPendingConnection(user.id, raw)");
  });

  it("연결 화면: 구성 ID는 플랫폼 앱 키 묶음, 비밀값 아님", () => {
    const platform = KEY_SECTIONS.find((s) => s.id === "cn-keys-platform");
    expect(platform?.providers).toContain("instagram_unified_config_id");
    expect(SECRET_KEY_PROVIDERS.has("instagram_unified_config_id")).toBe(false);
  });
});
