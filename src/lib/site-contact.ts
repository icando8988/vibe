/**
 * 공식 문의 메일(확정 값). 근거: DESIGN-PRIVACY-PLACEHOLDER-VALUES-20261202 §1 1번(주인님 직접 지시 "관리자 메일이야"), Master task_54697aee78a2.
 * 사이트 전체가 이 값 하나만 쓴다(Master msg_2104c259ceb4 "확인된 문의 주소를 한 곳에서 관리").
 * 지금은 꼬리말 문의 줄이 쓰고, 처리방침·약관이 들어오면 POLICY_CONTACT_EMAIL이 이 값을 가져다 쓴다.
 * 처리방침·약관 공개 전까지 mailto 링크와 ContactPoint 메타데이터는 만들지 않는다(Master 공개 범위 결정).
 */
export const SITE_CONTACT_EMAIL = "icando8988@gmail.com";
