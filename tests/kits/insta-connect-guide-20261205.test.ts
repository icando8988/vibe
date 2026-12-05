// 인스타 연결 안내 점검(IT12master msg_ed96c5f1b8a0, 2026-12-05): 화면 안내가 실제 연결 코드와 같은 값을 보여 주는지.
// 12-06 주인님 지시(FRONT-INSTA-REMOVE-BYOK): Instagram 로그인 방식(BYOK) 안내·단추·콜백 주소를 화면에서 지움. 남는 것은 Facebook 페이지 방식·통합 로그인.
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
    // Instagram 로그인(BYOK) 권한 상수·로그인 창은 2026-12-06 서버에서도 삭제
    expect(CLIENT).not.toContain("INSTAGRAM_LOGIN_SCOPES");
    expect(CLIENT).not.toMatch(/instagram_business_(basic|content_publish)/);
    expect(CLIENT).toMatch(/scope: FACEBOOK_INSTAGRAM_SCOPES/);
    expect(CLIENT).not.toContain("https://www.instagram.com/oauth/authorize");
    expect(SETTINGS).toMatch(/import \{ FACEBOOK_INSTAGRAM_SCOPES(, [A-Z_]+)* \} from "@\/server\/kit-instagram\/lib\/instagram\/client";/);
    expect(SETTINGS).toContain("FACEBOOK_INSTAGRAM_SCOPES.split(\",\")");
    expect(SETTINGS).toContain("data-meta-scopes");
  });

  it("리디렉션 주소는 실제 콜백과 같은 상수만 쓴다(글자 주소를 따로 적지 않음)", () => {
    for (const src of [SETTINGS, GUIDE]) {
      expect(src).toContain("FACEBOOK_REDIRECT_NEW");
      expect(src).not.toMatch(/\/api\/automation\/instagram\/instagram\/callback/);
      expect(src).not.toMatch(/\/api\/distribution\/oauth\/instagram/);
    }
  });

  it("키 칸 이름이 실제 칸 이름과 같다", () => {
    // Instagram 앱(meta_app_*) 칸은 2026-12-06 삭제 — 키 이름표는 Facebook 앱 쌍만
    expect(LABELS).not.toContain("meta_app_");
    expect(LABELS).toContain('facebook_app_id: "Facebook 앱 ID');
    expect(LABELS).toContain('facebook_app_secret: "Facebook 앱 시크릿 코드');
    expect(GUIDE).toContain("앱 ID / 앱 시크릿 코드");
    expect(GUIDE).not.toContain("Instagram 앱 ID / 시크릿</strong>");
    expect(SETTINGS).not.toContain("Facebook 앱 ID / 시크릿");
  });

  it("차단된 URL 질문에 남은 두 방식 주소(Facebook·통합 로그인)를 안내한다", () => {
    const start = GUIDE.indexOf("차단된 URL");
    const faq = GUIDE.slice(start, GUIDE.indexOf("</div>", start));
    expect(faq).toContain("{FACEBOOK_REDIRECT_NEW}");
    expect(faq).toContain("{UNIFIED_REDIRECT_NEW}");
  });
});

describe("Instagram 로그인 방식(BYOK) 삭제 — 설정·매뉴얼 화면", () => {
  it("BYOK 콜백 상수·권한 상수를 화면이 가져다 쓰지 않는다(Backend가 서버에서 지움)", () => {
    for (const src of [SETTINGS, GUIDE]) {
      expect(src).not.toContain("INSTAGRAM_REDIRECT_NEW");
      expect(src).not.toContain("INSTAGRAM_REDIRECT_OLD");
      expect(src).not.toContain("INSTAGRAM_REDIRECT_FOR");
      expect(src).not.toContain("INSTAGRAM_LOGIN_SCOPES");
      expect(src).not.toContain("callback/byok");
    }
  });

  it("설정 화면에 초록 연결 단추·Instagram 방식 다시 연결 단추·BYOK 안내가 없다", () => {
    expect(SETTINGS).not.toContain('value="instagram_login"');
    expect(SETTINGS).not.toContain('variant="instagram"');
    expect(SETTINGS).not.toContain("Instagram 로그인 방식으로 연결하기");
    expect(SETTINGS).not.toContain("Instagram 방식 새 주소로");
    expect(SETTINGS).not.toContain("Instagram 로그인이 포함된 API 설정");
    expect(SETTINGS).not.toContain("Invalid platform app");
    expect(SETTINGS).not.toContain("API 키 방식으로 연결하기");
  });

  it("설정 화면: Facebook 칸만 남고 예전 앱 ID 칸(meta 쌍)은 지웠다(12-06 FRONT-DIST-INSTA-REMOVE, Backend가 키 종류도 지움)", () => {
    expect(SETTINGS.indexOf("FACEBOOK_PROVIDERS.map(")).toBeGreaterThan(0);
    expect(SETTINGS).not.toContain("META_PROVIDERS");
    expect(SETTINGS).not.toContain("meta_app_");
    expect(SETTINGS).not.toContain("data-meta-legacy-keys");
    expect(SETTINGS).not.toContain("예전 앱 ID 칸");
    expect(read("src/components/kit-instagram/settings/ApiKeyRow.tsx")).not.toContain("meta_app_");
  });

  it("설정 화면 주소 안내 번호가 빈칸 없이 이어진다(①~⑥, ⑦ 없음)", () => {
    for (const n of ["①", "②", "③", "④", "⑤", "⑥"]) expect(SETTINGS, n).toContain(`${n} `);
    expect(SETTINGS).not.toContain("⑦");
  });

  it("매뉴얼: Instagram 로그인 경로·FAQ가 없고 두 가지 경로만 안내한다", () => {
    expect(GUIDE).not.toContain("Instagram 로그인 방식");
    expect(GUIDE).not.toContain("초록 버튼");
    expect(GUIDE).not.toContain("Invalid platform app");
    expect(GUIDE).not.toContain("Instagram 로그인이 포함된 API 설정");
    expect(GUIDE).toContain("📘 경로 A. Facebook 페이지 방식 (파란 버튼)");
    expect(GUIDE).toContain("🔗 경로 B. 통합 로그인 방식");
    expect(GUIDE).not.toContain("경로 C");
    expect(GUIDE).toContain("Meta 개발자 센터 계정 연동 2가지 경로 안내");
  });
});
