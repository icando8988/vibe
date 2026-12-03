import type { ReactNode } from "react";
import { EmailText } from "@/components/email-text";

/**
 * 회원 공용 개인정보 화면 본문(DIST-PROFILE, Design DESIGN-DIST-DASHBOARD-PROFILE-SPEC 6·10절, Master msg_1c940c9c8de3).
 * /me/profile(회원 공용)과 /admin/profile(관리자 진입점)이 같은 순서로 쓴다: 계정 → 기본 정보 → 비밀번호 변경 → 로그아웃.
 * - 이메일은 입력칸이 아니라 글(EmailText: @·점 뒤 줄바꿈, 낭독은 주소 한 덩어리). disabled 입력으로 만들지 않는다.
 * - 이메일 변경(Claude-master msg_4a0545499250, Backend BE-EMAIL-CHANGE-CONTRACT): 기본은 읽기 전용 글, '이메일 바꾸기' 펼침 안에 양식.
 *   확인 메일을 기다리는 동안은 '확인 메일 대기' 줄에 새 주소를 보인다. 동작이 없으면 예전처럼 '이메일은 바꿀 수 없습니다.'
 * - 저장 동작을 받은 양식만 보인다. 동작이 아직 없으면 누를 수 없는 단추 대신 "준비 중" 한 줄만 둔다(가짜 기능 금지).
 * - 모든 저장은 로그인한 본인만(서버 동작이 다시 판정). 다른 사람을 고르는 칸은 두지 않는다.
 * - 여백 규칙은 기존 내 정보 전용 클래스(ds-admin-profile-facts, h2.ds-admin-profile-password)를 그대로 쓴다.
 */
export function AccountProfile({
  email,
  adminApproved = false,
  notice,
  basic,
  password,
  emailChange,
  pendingEmail = null,
}: {
  email: string | null;
  /** 승인된 관리자에게만 "관리자 상태 승인됨" 한 줄을 더한다. */
  adminApproved?: boolean;
  /** 저장 결과 안내(StatusNotice announce). 묶음 위에 둔다. */
  notice?: ReactNode;
  basic: ReactNode;
  password: ReactNode;
  /** 이메일 바꾸기 양식(AccountEmailChangeForm). 없으면 바꿀 수 없다는 한 줄. */
  emailChange?: ReactNode;
  /** 확인 메일을 기다리는 새 주소(readMyEmailState). */
  pendingEmail?: string | null;
}) {
  return (
    <>
      {notice}
      <h2>계정</h2>
      <dl className="dc-facts ds-admin-profile-facts">
        <dt>로그인 이메일</dt>
        <dd>{email ? <EmailText email={email} /> : "확인할 수 없습니다."}</dd>
        {adminApproved ? (
          <>
            <dt>관리자 상태</dt>
            <dd>승인됨</dd>
          </>
        ) : null}
        {emailChange && pendingEmail ? (
          <>
            <dt>확인 메일 대기</dt>
            <dd><EmailText email={pendingEmail} /></dd>
          </>
        ) : null}
      </dl>
      {emailChange ? (
        <>
          {pendingEmail ? <p className="ds-muted">지금 주소와 새 주소로 보낸 두 메일의 링크를 모두 눌러야 바뀝니다. 그 전까지는 지금 주소로 로그인합니다. 메일이 오지 않으면 스팸함을 확인하거나 다시 보내 주세요.</p> : null}
          <details className="ds-account-email-change">
            <summary className="ds-button ds-button--secondary">이메일 바꾸기</summary>
            {emailChange}
          </details>
        </>
      ) : (
        <p className="ds-muted">이메일은 바꿀 수 없습니다.</p>
      )}
      <h2>기본 정보</h2>
      {basic}
      <h2 className="ds-admin-profile-password">비밀번호 변경</h2>
      {password}
      <h2 className="ds-admin-profile-logout">로그아웃</h2>
      <p>이 기기에서 로그아웃합니다.</p>
      {/* POST /auth/signout(같은 출처 폼만 허용). 위험 색을 쓰지 않는다. */}
      <form action="/auth/signout" method="post">
        <button className="ds-button ds-button--secondary" type="submit">로그아웃</button>
      </form>
    </>
  );
}

type FormAction = (formData: FormData) => void | Promise<void>;

/**
 * 이메일 바꾸기: 새 이메일 + 현재 비밀번호(재인증). 결과는 returnTo 화면으로 돌아온다(서버가 /admin/profile·/me/profile만 허용).
 * 비밀번호 칸은 빈칸으로 시작, 값 속성 없음. id는 비밀번호 변경 양식과 겹치지 않게 email- 접두.
 */
export function AccountEmailChangeForm({ action, returnTo, idPrefix = "account" }: { action: FormAction; returnTo: "/me/profile" | "/admin/profile"; idPrefix?: string }) {
  return (
    <form className="ds-editor-fields" action={action}>
      <input type="hidden" name="returnTo" value={returnTo} />
      <label htmlFor={`${idPrefix}-new-email`}>새 이메일</label>
      <input id={`${idPrefix}-new-email`} name="newEmail" type="email" autoComplete="email" inputMode="email" spellCheck={false} autoCapitalize="off" required aria-describedby={`${idPrefix}-new-email-help`} />
      <p id={`${idPrefix}-new-email-help`} className="ds-muted">지금 주소와 새 주소로 확인 메일을 보냅니다. 두 메일의 링크를 모두 눌러야 바뀝니다.</p>
      <label htmlFor={`${idPrefix}-email-current-password`}>현재 비밀번호</label>
      <input id={`${idPrefix}-email-current-password`} name="currentPassword" type="password" autoComplete="current-password" required />
      <div className="ds-actions">
        <button className="ds-button ds-button--primary" type="submit">확인 메일 보내기</button>
      </div>
    </form>
  );
}

/**
 * 기본 정보: 이름(선택, 40자), 휴대폰 번호(선택). 계약 BE-MEMBER-PROFILE-CONTRACT(member_contacts, 본인만).
 * 빈 칸으로 저장하면 지운다(Claude-master 결정 msg_1e8059bfeda0). 동작이 없으면 준비 중 한 줄.
 */
export function AccountBasicForm({ action, name = "", phone = "" }: { action?: FormAction; name?: string; phone?: string }) {
  if (!action) return <p className="ds-muted">이름과 휴대폰 번호 저장은 준비 중입니다.</p>;
  return (
    <form className="ds-editor-fields" action={action}>
      <label htmlFor="account-name">이름 (선택)</label>
      <input id="account-name" name="name" defaultValue={name} autoComplete="name" maxLength={40} aria-describedby="account-name-help" />
      <p id="account-name-help" className="ds-muted">선택 항목입니다. 비우고 저장하면 이름이 지워집니다.</p>
      <label htmlFor="account-phone">휴대폰 번호 (선택)</label>
      <input id="account-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" defaultValue={phone} aria-describedby="account-phone-help" />
      <p id="account-phone-help" className="ds-muted">선택 항목입니다. 숫자만 입력해도 됩니다. 비우고 저장하면 휴대폰 번호가 지워집니다.</p>
      <div className="ds-actions">
        <button className="ds-button ds-button--primary" type="submit">저장</button>
      </div>
    </form>
  );
}

/** 비밀번호 변경(현재·새·새 확인, 비밀번호 관리자용 숨김 username). 필드 이름은 기존 관리자 동작과 같다. */
export function AccountPasswordForm({ action, username, min, idPrefix = "account" }: { action?: FormAction; username: string | null; min: number; idPrefix?: string }) {
  if (!action) return <p className="ds-muted">비밀번호 변경은 준비 중입니다.</p>;
  return (
    <form className="ds-editor-fields" action={action}>
      <input type="text" name="username" autoComplete="username" defaultValue={username ?? ""} hidden readOnly />
      <label htmlFor={`${idPrefix}-current-password`}>현재 비밀번호</label>
      <input id={`${idPrefix}-current-password`} name="currentPassword" type="password" autoComplete="current-password" required />
      <label htmlFor={`${idPrefix}-new-password`}>새 비밀번호</label>
      <input id={`${idPrefix}-new-password`} name="newPassword" type="password" autoComplete="new-password" minLength={min} required aria-describedby={`${idPrefix}-new-password-help`} />
      <p id={`${idPrefix}-new-password-help`} className="ds-muted">{min}자 이상, 현재와 다른 비밀번호로 정하세요.</p>
      <label htmlFor={`${idPrefix}-new-password-confirm`}>새 비밀번호 확인</label>
      <input id={`${idPrefix}-new-password-confirm`} name="newPasswordConfirm" type="password" autoComplete="new-password" minLength={min} required />
      <div className="ds-actions">
        <button className="ds-button ds-button--primary" type="submit">비밀번호 바꾸기</button>
      </div>
    </form>
  );
}
