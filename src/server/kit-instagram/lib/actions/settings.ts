"use server";

import { requireProgramAccess } from "@/server/kit-instagram/lib/access";
import { KEY_SETTINGS_MESSAGE } from "@/server/kit-instagram/lib/operatorKeys";

// 인스타 키트 v1.11 이식: 원본은 user_api_keys에 회원 키를 평문 저장했다(cron-job.org 키를 바꾸면 예약 작업도 다시 켬).
// 사이트에서는 키 저장·삭제를 관리자 연결 관리 화면(키 저장소, 암호화)에서만 한다. 이 동작은 안내만 돌려준다.

export interface SaveApiKeyState {
  error?: string;
  success?: boolean;
}

export async function saveApiKeyAction(
  _prevState: SaveApiKeyState,
  _formData: FormData,
): Promise<SaveApiKeyState> {
  await requireProgramAccess();
  return { error: KEY_SETTINGS_MESSAGE };
}

export async function deleteApiKeyAction(_formData: FormData) {
  await requireProgramAccess();
}
