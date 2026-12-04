"use server";

/**
 * 글 생성 AI 선택 저장 서버 동작(공급자·공급자별 모델·이미지 모델). 계약: BE-AI-CONTENT-PROVIDERS-PLAN-20261204-CC-BACKEND-01.md 5절.
 * 값은 공용 목록 안에서만 받는다(서버가 다시 검사). 결과는 허용 목록 notice 코드로만 돌려준다.
 */
import { redirect } from "next/navigation";
import { saveAiPreference } from "@/server/ai/preferences";

const PAGE = "/admin/distribution/connections";

export async function saveAiPreferenceAction(formData: FormData): Promise<void> {
  const notice = await saveAiPreference(formData.get("key"), formData.get("value"));
  redirect(`${PAGE}?notice=${notice}#cn-ai`);
}
