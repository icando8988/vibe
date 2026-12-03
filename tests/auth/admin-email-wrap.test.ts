import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmailText, splitEmail } from "@/components/email-text";

describe("ADMIN-EMAIL-WRAP 메일 주소 줄바꿈 자리", () => {
  it("@ 뒤와 점 뒤에서만 자르고, 이어 붙이면 원래 주소다", () => {
    const email = "applicant.longname@example-mail.com";
    expect(splitEmail(email)).toEqual(["applicant.", "longname@", "example-mail.", "com"]);
    expect(splitEmail(email).join("")).toBe(email);
    expect(splitEmail("admin")).toEqual(["admin"]);
  });

  it("낭독용 한 덩어리와 화면용 조각을 따로 둔다", () => {
    const html = renderToStaticMarkup(createElement(EmailText, { email: "admin@example.com", srPrefix: "로그인 계정 " }));
    expect(html).toContain('<span class="ds-visually-hidden">로그인 계정 admin@example.com</span>');
    expect(html).toContain('<span aria-hidden="true">admin@<wbr/>example.<wbr/>com</span>');
  });

  it("내 정보 목록·소제목 여백 규칙은 내 정보 화면 전용 클래스에만 걸린다(Master msg_13a3202b3c9d)", () => {
    const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");
    expect(css).not.toContain(".ds-main--keep-all .dc-facts");
    expect(css).not.toContain(".ds-main--keep-all form.ds-editor-fields + h2");
    expect(css).toContain("form.ds-editor-fields + h2:is(.ds-admin-profile-password, .ds-admin-profile-logout) { margin-top: 2.4rem; }"); // Design R1-CHECK F2: 로그아웃 소제목도 같은 간격
    // DIST-PROFILE: 내 정보 본문은 공용 부품(/me/profile·/admin/profile)으로 옮겼다. 두 화면만 그 부품을 쓴다.
    const account = readFileSync(join(process.cwd(), "src/components/account/account-profile.tsx"), "utf8");
    expect(account).toContain('<dl className="dc-facts ds-admin-profile-facts">');
    expect(account).toContain('<h2 className="ds-admin-profile-password">비밀번호 변경</h2>');
    expect(account).toContain('<h2 className="ds-admin-profile-logout">로그아웃</h2>');
    for (const file of ["src/app/admin/profile/page.tsx", "src/app/me/profile/page.tsx"]) expect(readFileSync(join(process.cwd(), file), "utf8")).toContain("<AccountProfile");
    for (const file of ["src/app/admin/page.tsx"]) expect([file, readFileSync(join(process.cwd(), file), "utf8").includes("ds-admin-profile")]).toEqual([file, false]);
  });

  it("머리·내 정보가 같은 부품을 쓴다(권한 승인 화면은 12-03 주인님 결정으로 없앰)", () => {
    for (const file of ["src/app/admin/layout.tsx", "src/components/account/account-profile.tsx"]) {
      expect(readFileSync(join(process.cwd(), file), "utf8")).toContain("<EmailText");
    }
  });
});
