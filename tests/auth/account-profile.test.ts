/**
 * DIST-PROFILE 회원 공용 내 정보(Design DESIGN-DIST-DASHBOARD-PROFILE-SPEC 6·10절, Master msg_1c940c9c8de3).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AccountBasicForm, AccountEmailChangeForm, AccountPasswordForm, AccountProfile } from "@/components/account/account-profile";

const render = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
/** id(또는 name)로 input 태그 하나를 꺼낸다. 속성 순서는 React가 정하므로 속성별로 확인한다. */
const input = (html: string, attr: string) => html.match(new RegExp(`<input[^>]*${attr}[^>]*>`))?.[0] ?? "";

describe("공용 내 정보 부품", () => {
  it("순서: 계정 → 기본 정보 → 비밀번호 변경 → 로그아웃, 이메일은 입력칸이 아닌 글", () => {
    const html = render(createElement(AccountProfile, { email: "member@example.com", basic: createElement(AccountBasicForm), password: createElement(AccountPasswordForm, { username: null, min: 8 }) }));
    const order = ["<h2>계정</h2>", "<h2>기본 정보</h2>", '<h2 class="ds-admin-profile-password">비밀번호 변경</h2>', '<h2 class="ds-admin-profile-logout">로그아웃</h2>'].map((h) => html.indexOf(h));
    expect(order.every((n) => n >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('<span class="ds-visually-hidden">member@example.com</span>');
    expect(html).not.toMatch(/<input[^>]*type="email"/);
    expect(html).toContain("이메일은 바꿀 수 없습니다.");
    expect(html).not.toContain("관리자 상태");
    expect(html).toContain('<form action="/auth/signout" method="post"><button class="ds-button ds-button--secondary" type="submit">로그아웃</button></form>');
  });

  it("관리자에게만 관리자 상태 한 줄", () => {
    const html = render(createElement(AccountProfile, { email: null, adminApproved: true, basic: null, password: null }));
    expect(html).toContain("<dt>관리자 상태</dt><dd>승인됨</dd>");
    expect(html).toContain("확인할 수 없습니다.");
  });

  it("저장 동작이 없으면 양식·단추 대신 준비 중 한 줄(가짜 기능 없음)", () => {
    expect(render(createElement(AccountBasicForm))).toBe('<p class="ds-muted">이름과 휴대폰 번호 저장은 준비 중입니다.</p>');
    expect(render(createElement(AccountPasswordForm, { username: "a@b.c", min: 8 }))).toBe('<p class="ds-muted">비밀번호 변경은 준비 중입니다.</p>');
  });

  it("기본 정보 양식: 이름 40자·autocomplete name, 휴대폰 선택 type=tel·inputmode·autocomplete tel·도움말 연결", () => {
    const html = render(createElement(AccountBasicForm, { action: async () => {}, name: "홍길동", phone: "" }));
    const nameTag = input(html, 'id="account-name"');
    for (const a of ['name="name"', 'autoComplete="name"', 'maxLength="40"', 'value="홍길동"']) expect([a, nameTag.includes(a)]).toEqual([a, true]);
    expect(html).toContain('<label for="account-phone">휴대폰 번호 (선택)</label>');
    const phoneTag = input(html, 'id="account-phone"');
    for (const a of ['type="tel"', 'inputMode="tel"', 'autoComplete="tel"', 'name="phone"']) expect([a, phoneTag.includes(a)]).toEqual([a, true]);
    expect(html).toContain('aria-describedby="account-phone-help"');
    expect(html).toContain("선택 항목입니다. 숫자만 입력해도 됩니다. 비우고 저장하면 휴대폰 번호가 지워집니다.");
    expect(html).not.toContain("번호가 지워집니다. 비우고");
    expect(html).toContain('<label for="account-name">이름 (선택)</label>');
    expect(nameTag).toContain('aria-describedby="account-name-help"');
    expect(html).toContain("선택 항목입니다. 비우고 저장하면 이름이 지워집니다.");
    expect(html).not.toMatch(/연락|인증/);
  });

  it("비밀번호 양식: 기존 관리자 동작과 같은 필드 이름, 숨김 username", () => {
    const html = render(createElement(AccountPasswordForm, { action: async () => {}, username: "a@b.c", min: 8, idPrefix: "admin" }));
    for (const n of ["currentPassword", "newPassword", "newPasswordConfirm"]) expect(html).toContain(`name="${n}"`);
    expect(html).toContain('id="admin-current-password"');
    const userTag = input(html, 'name="username"');
    for (const a of ['autoComplete="username"', 'hidden=""', 'readOnly=""', 'value="a@b.c"']) expect([a, userTag.includes(a)]).toEqual([a, true]);
  });

  it("이메일 바꾸기: 동작이 있으면 읽기 전용 글 + 펼침 양식(새 이메일 type=email, 현재 비밀번호 빈칸), 대기 주소 줄", () => {
    const form = createElement(AccountEmailChangeForm, { action: async () => {}, returnTo: "/me/profile" });
    const html = render(createElement(AccountProfile, { email: "old@example.com", basic: null, password: null, emailChange: form, pendingEmail: "new@example.com" }));
    expect(html).not.toContain("이메일은 바꿀 수 없습니다.");
    expect(html).toContain('<details class="ds-account-email-change"><summary class="ds-button ds-button--secondary">이메일 바꾸기</summary><form');
    // Design E1: 펼친 단추 아래·펼침 뒤 소제목 간격
    const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");
    expect(css).toContain(".ds-main .ds-account-email-change[open] > summary { margin-bottom: 1rem; }");
    expect(css).toContain(".ds-main .ds-account-email-change + h2 { margin-top: 2.4rem; }");
    expect(html).toContain("<dt>확인 메일 대기</dt>");
    expect(html).toContain('<span class="ds-visually-hidden">new@example.com</span>');
    expect(html).toContain("지금 주소와 새 주소로 보낸 두 메일의 링크를 모두 눌러야 바뀝니다. 그 전까지는 지금 주소로 로그인합니다. 메일이 오지 않으면 스팸함을 확인하거나 다시 보내 주세요.");
    expect(html).toContain("지금 주소와 새 주소로 확인 메일을 보냅니다. 두 메일의 링크를 모두 눌러야 바뀝니다.");
    expect(html).not.toMatch(/(?<!지금 주소와 )새 주소로 (보낸|확인)/);
    expect(html).toContain('<input type="hidden" name="returnTo" value="/me/profile"/>');
    const mail = input(html, 'name="newEmail"');
    for (const a of ['type="email"', 'autoComplete="email"', 'required=""', 'id="account-new-email"']) expect([a, mail.includes(a)]).toEqual([a, true]);
    const pw = input(html, 'name="currentPassword"');
    for (const a of ['type="password"', 'autoComplete="current-password"', 'id="account-email-current-password"']) expect([a, pw.includes(a)]).toEqual([a, true]);
    expect(pw).not.toMatch(/value=/);
    // 계정 묶음 순서: 로그인 이메일 → 대기 줄 → 펼침 → 기본 정보
    const order = ["<dt>로그인 이메일</dt>", "<dt>확인 메일 대기</dt>", "이메일 바꾸기</summary>", "<h2>기본 정보</h2>"].map((h) => html.indexOf(h));
    expect(order.every((n) => n >= 0) && [...order].sort((a, b) => a - b).join() === order.join()).toBe(true);
  });

  it("이메일 바꾸기: 대기 주소가 없으면 대기 줄 없음, 동작이 없으면 대기 주소가 있어도 예전 한 줄만", () => {
    const form = createElement(AccountEmailChangeForm, { action: async () => {}, returnTo: "/admin/profile", idPrefix: "admin" });
    const none = render(createElement(AccountProfile, { email: "a@b.c", basic: null, password: null, emailChange: form }));
    expect(none).not.toContain("확인 메일 대기");
    expect(none).toContain('id="admin-new-email"');
    expect(none).toContain('value="/admin/profile"');
    const off = render(createElement(AccountProfile, { email: "a@b.c", basic: null, password: null, pendingEmail: "x@y.z" }));
    expect(off).toContain("이메일은 바꿀 수 없습니다.");
    expect(off).not.toMatch(/확인 메일 대기|<details/);
  });
});

describe("두 경로가 같은 부품", () => {
  const me = readFileSync(join(process.cwd(), "src/app/me/profile/page.tsx"), "utf8");
  const admin = readFileSync(join(process.cwd(), "src/app/admin/profile/page.tsx"), "utf8");
  it("/me/profile: 내 정보 keepAll, Backend 저장·비밀번호 동작 연결(BE-MEMBER-PROFILE), 읽기 실패면 양식 없음, 비로그인은 로그인 안내", () => {
    expect(me).toContain('<PageMain title="내 정보" keepAll>');
    expect(me).toContain("<AccountBasicForm action={saveMyProfileAction}");
    expect(me).toContain("<AccountPasswordForm action={changeMyPasswordAction}");
    expect(me).toMatch(/contact\.status === "ok" \? \(\s*<AccountBasicForm/);
    expect(me).toContain("formatPhone(contact.phone)");
    expect(me).toContain("잠시 후 이 화면을 다시 열어 주세요.");
    expect(me).toContain("myProfileNotice(params.notice)");
    expect(me).not.toMatch(/saveAdminDisplayName|changeAdminPassword/);
    expect(me).toContain("<AccountEmailChangeForm action={requestEmailChangeAction} returnTo=\"/me/profile\" />");
    expect(me).toContain("emailState.status === \"ok\" ? emailState.pendingEmail : null");
    expect(me).toContain('query: { returnTo: "/me/profile" }');
  });
  it("/admin/profile: 같은 부품에 기존 표시 이름·비밀번호 동작을 넘기고, 돌아가기는 콘텐츠 배포로", () => {
    expect(admin).toContain("<AccountProfile");
    expect(admin).toContain("action={saveAdminDisplayName}");
    expect(admin).toContain("action={changeAdminPassword}");
    expect(admin).toContain("<AccountEmailChangeForm action={requestEmailChangeAction} returnTo=\"/admin/profile\" idPrefix=\"admin\" />");
    expect(admin).toContain('href="/admin/distribution">콘텐츠 배포로 돌아가기');
  });
  it("/me에서 내 정보로 가는 링크", () => {
    expect(readFileSync(join(process.cwd(), "src/app/me/page.tsx"), "utf8").split('href="/me/profile"').length - 1).toBe(2);
  });
});
