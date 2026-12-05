// 인스타 연결 안내 점검(IT12master msg_ed96c5f1b8a0, 2026-12-05): 화면 안내가 실제 연결 코드와 같은 값을 보여 주는지.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");
const SETTINGS = read("src/app/admin/automation/instagram/settings/page.tsx");
const GUIDE = read("src/app/admin/automation/instagram/guide/page.tsx");
const CLIENT = read("src/server/kit-instagram/lib/instagram/client.ts");
const LABELS = read("src/server/kit-instagram/lib/apiKeyLabels.ts");

describe("인스타 연결 안내 = 실제 연결 값", () => {
  it("요청 권한 상수를 내보내고 설정 화면이 그 상수를 그대로 그린다", () => {
    expect(CLIENT).toMatch(/export const FACEBOOK_INSTAGRAM_SCOPES = \[/);
    expect(CLIENT).toMatch(/export const INSTAGRAM_LOGIN_SCOPES = "instagram_business_basic,instagram_business_content_publish"/);
    expect(CLIENT).toMatch(/scope: FACEBOOK_INSTAGRAM_SCOPES/);
    expect(CLIENT).toMatch(/scope: INSTAGRAM_LOGIN_SCOPES/);
    expect(SETTINGS).toMatch(/import \{ FACEBOOK_INSTAGRAM_SCOPES, INSTAGRAM_LOGIN_SCOPES(, [A-Z_]+)* \} from "@\/server\/kit-instagram\/lib\/instagram\/client";/);
    expect(SETTINGS).toContain("FACEBOOK_INSTAGRAM_SCOPES.split(\",\")");
    expect(SETTINGS).toContain("INSTAGRAM_LOGIN_SCOPES.split(\",\")");
    expect(SETTINGS).toContain("data-meta-scopes");
  });

  it("리디렉션 주소는 실제 콜백과 같은 상수만 쓴다(글자 주소를 따로 적지 않음)", () => {
    for (const src of [SETTINGS, GUIDE]) {
      expect(src).toContain("INSTAGRAM_REDIRECT_NEW");
      expect(src).toContain("FACEBOOK_REDIRECT_NEW");
      expect(src).not.toMatch(/\/api\/automation\/instagram\/instagram\/callback/);
      expect(src).not.toMatch(/\/api\/distribution\/oauth\/instagram/);
    }
  });

  it("단계 번호를 붙이지 않고 메뉴 경로를 화면끼리 맞춘다", () => {
    expect(SETTINGS).not.toContain("4. Instagram 비즈니스 로그인 설정");
    expect(GUIDE).not.toContain("앱 대시보드 › Instagram 로그인 ›");
    expect(GUIDE).not.toContain("이용 사례 › Instagram API ›");
    const path = "이용 사례 › 맞춤 설정 › Instagram 로그인이 포함된 API 설정";
    expect(SETTINGS).toContain(path);
    expect(GUIDE).toContain(path);
  });

  it("키 칸 이름이 실제 칸 이름과 같다", () => {
    expect(LABELS).toContain('meta_app_id: "Instagram 앱 ID"');
    expect(LABELS).toContain('meta_app_secret: "Instagram 앱 시크릿 코드"');
    expect(GUIDE).toContain("Instagram 앱 ID / Instagram 앱 시크릿 코드");
    expect(GUIDE).toContain("앱 ID / 앱 시크릿 코드");
    expect(GUIDE).not.toContain("Instagram 앱 ID / 시크릿</strong>");
    expect(SETTINGS).not.toContain("Facebook 앱 ID / 시크릿");
  });

  it("차단된 URL 질문에 두 방식 주소를 모두 안내한다", () => {
    const faq = GUIDE.slice(GUIDE.indexOf("차단된 URL"), GUIDE.indexOf("Invalid platform app"));
    expect(faq).toContain("{FACEBOOK_REDIRECT_NEW}");
    expect(faq).toContain("{INSTAGRAM_REDIRECT_NEW}");
  });
});
