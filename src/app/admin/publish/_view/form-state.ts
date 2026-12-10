/** 발행 화면 양식 상태(서버 동작과 화면이 같이 쓴다). 실패 때 seq를 올려 같은 안내도 다시 읽히게 한다. */
export interface HubFormState {
  seq: number;
  tone: "info" | "warning" | "error" | null;
  message: string | null;
  /** 안내 본문(연결 시험 결과 등). 없으면 제목만 */
  detail?: string | null;
  /** BLOCKED: 플랫폼 이름별 고칠 것 */
  blocks?: { name: string; message: string }[] | null;
  /** CONFLICT: 새로 불러오기 단추를 보인다 */
  reload?: boolean;
}
export const INITIAL_HUB_FORM_STATE: HubFormState = { seq: 0, tone: null, message: null };
export type HubAction = (prev: HubFormState, formData: FormData) => Promise<HubFormState>;

/** 사진 올리기 준비(서버가 경로·서명 주소를 정한다) */
export type PrepareUpload = (input: { contentType: string; size: number }) => Promise<{ ok: true; path: string; signedUrl: string } | { ok: false; message: string }>;
