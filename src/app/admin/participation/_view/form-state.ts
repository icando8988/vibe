/** 참여·입금 관리자 양식 상태(서버 동작과 화면이 같이 쓴다). 실패 때 seq를 올려 같은 안내도 다시 읽히게 한다. */
export interface PpFormState {
  seq: number;
  tone: "warning" | "error" | null;
  message: string | null;
}
export const INITIAL_PP_FORM_STATE: PpFormState = { seq: 0, tone: null, message: null };
export type PpAction = (prev: PpFormState, formData: FormData) => Promise<PpFormState>;
