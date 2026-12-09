/** 참여·입금 관리자 양식 상태(서버 동작과 화면이 같이 쓴다). 실패 때 seq를 올려 같은 안내도 다시 읽히게 한다. */
export interface PpFormState {
  seq: number;
  tone: "warning" | "error" | null;
  message: string | null;
}
export const INITIAL_PP_FORM_STATE: PpFormState = { seq: 0, tone: null, message: null };
export type PpAction = (prev: PpFormState, formData: FormData) => Promise<PpFormState>;

/** 환불 계좌 보기 상태. 계좌는 이 상태(화면 메모리)에만 있고 주소·쿠키·기록에 남기지 않는다. */
export interface RefundAccountState {
  seq: number;
  tone: "warning" | "error" | null;
  message: string | null;
  account: { bankName: string; accountNumber: string; holderName: string } | null;
  /** 서버가 한국 시간 글로 바꿔 넣은 저장 시각 */
  submittedAt: string | null;
}
export const INITIAL_REFUND_ACCOUNT_STATE: RefundAccountState = { seq: 0, tone: null, message: null, account: null, submittedAt: null };
export type RefundAccountAction = (prev: RefundAccountState, formData: FormData) => Promise<RefundAccountState>;
