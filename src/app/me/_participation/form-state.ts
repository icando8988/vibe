/** 회원 참여 양식 상태(서버 동작과 화면이 같이 쓴다). 실패 때 seq를 올려 같은 안내도 다시 읽히게 한다. */
export interface MpFormState {
  seq: number;
  tone: "warning" | "error" | null;
  message: string | null;
}
export const INITIAL_MP_FORM_STATE: MpFormState = { seq: 0, tone: null, message: null };
export type MpAction = (prev: MpFormState, formData: FormData) => Promise<MpFormState>;
