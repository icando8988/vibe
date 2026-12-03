/**
 * /me/profile 결과 안내 허용 목록 시험: 내 정보 11종(BE-MEMBER-PROFILE-CONTRACT 2절) + 이메일 변경 새 코드 5종(BE-EMAIL-CHANGE-CONTRACT 2절).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EMAIL_CHANGE_NOTICES } from "@/components/account/email-change-notice";
import { MY_PROFILE_NOTICES, myProfileNotice } from "@/app/me/profile/profile-notice";

describe("내 정보 결과 안내", () => {
  it("계약 11종 + 이메일 변경 6종(partial 포함)과 정확히 같다", () => {
    expect(Object.keys(MY_PROFILE_NOTICES).sort()).toEqual(
      ["current_required", "current_wrong", "invalid_name", "invalid_password", "invalid_phone", "password_failed", "password_mismatch", "password_saved", "rate_limited", "save_failed", "saved",
       "email_change_sent", "email_change_confirmed", "invalid_email", "same_email", "email_change_failed", "email_change_partial"].sort(),
    );
  });
  it("성공 둘은 info, 나머지는 error", () => {
    expect(myProfileNotice("saved")?.tone).toBe("info");
    expect(myProfileNotice("password_saved")?.tone).toBe("info");
    expect(myProfileNotice("invalid_phone")?.tone).toBe("error");
    expect(myProfileNotice("email_change_sent")?.tone).toBe("info");
    expect(myProfileNotice("email_change_confirmed")?.tone).toBe("info");
    expect(myProfileNotice("email_change_partial")?.tone).toBe("info");
    expect(myProfileNotice("email_change_failed")?.tone).toBe("error");
  });
  it("목록 밖·이상한 값은 무시", () => {
    for (const bad of ["", "toString", "__proto__", "constructor", "<script>", undefined, null, ["saved"]]) expect(myProfileNotice(bad)).toBeNull();
  });
  it("문구에 연락·인증 용도 말이 없다(Design 권고)", () => {
    for (const t of Object.values(MY_PROFILE_NOTICES)) expect(t).not.toMatch(/연락|본인 인증/);
  });
});

describe("이메일 변경 안내(두 화면 공용)", () => {
  it("가입 여부를 드러내는 말이 없다(이미 쓰는 주소도 email_change_failed)", () => {
    for (const t of Object.values(EMAIL_CHANGE_NOTICES)) expect(t).not.toMatch(/이미|가입|사용 중|존재/);
  });
  it("안전한 이메일 변경: 두 주소 안내, 한쪽만 확인한 상태 안내, 실패 문구는 그대로(비밀번호 틀림은 current_wrong)", () => {
    expect(EMAIL_CHANGE_NOTICES.email_change_sent).toContain("지금 주소와 새 주소로");
    expect(EMAIL_CHANGE_NOTICES.email_change_partial).toBe("한 주소의 확인이 끝났습니다. 다른 주소로 온 메일의 링크도 눌러야 바뀝니다.");
    expect(EMAIL_CHANGE_NOTICES.email_change_failed).toBe("이메일을 바꾸지 못했습니다. 주소를 확인하고 잠시 후 다시 시도해 주세요.");
  });
  it("관리자 내 정보도 같은 코드를 받는다", () => {
    const admin = readFileSync(join(process.cwd(), "src/app/admin/profile/page.tsx"), "utf8");
    expect(admin).toContain("...EMAIL_CHANGE_NOTICES,");
    expect(admin).toContain("...EMAIL_CHANGE_SUCCESS]");
  });
});
