import type { ReactNode } from "react";
import { EmailText } from "@/components/email-text";

/**
 * 회원 공용 개인정보 화면 본문(DIST-PROFILE, Design DESIGN-DIST-DASHBOARD-PROFILE-SPEC 6·10절, Master msg_1c940c9c8de3).
 * /me/profile(회원 공용)과 /admin/profile(관리자 진입점)이 같은 순서로 쓴다: 계정 → 기본 정보 → 비밀번호 변경 → 로그아웃.
 * - 이메일은 입력칸이 아니라 글(EmailText: @·점 뒤 줄바꿈, 낭독은 주소 한 덩어리). disabled 입력으로 만들지 않는다.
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
}: {
  email: string | null;
  /** 승인된 관리자에게만 "관리자 상태 승인됨" 한 줄을 더한다. */
  adminApproved?: boolean;
  /** 저장 결과 안내(StatusNotice announce). 묶음 위에 둔다. */
  notice?: ReactNode;
  basic: ReactNode;
  password: ReactNode;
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
      </dl>
      <p className="ds-muted">이메일은 바꿀 수 없습니다.</p>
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

/** 기본 정보: 이름(40자), 휴대폰 번호(선택). 저장·삭제 계약은 Backend가 정한다(지금은 동작 없음 → 준비 중). */
export function AccountBasicForm({ action, name = "", phone = "" }: { action?: FormAction; name?: string; phone?: string }) {
  if (!action) return <p className="ds-muted">이름과 휴대폰 번호 저장은 준비 중입니다.</p>;
  return (
    <form className="ds-editor-fields" action={action}>
      <label htmlFor="account-name">이름</label>
      <input id="account-name" name="name" defaultValue={name} autoComplete="name" maxLength={40} />
      <label htmlFor="account-phone">휴대폰 번호 (선택)</label>
      <input id="account-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" defaultValue={phone} aria-describedby="account-phone-help" />
      <p id="account-phone-help" className="ds-muted">선택 항목입니다. 숫자만 입력해도 됩니다.</p>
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
