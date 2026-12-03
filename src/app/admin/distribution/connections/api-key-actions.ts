"use server";

/**
 * API 등록 서버 동작(운영자 API 키 저장소). 계약: BE-API-KEY-REGISTRY-CONTRACT-20261203-CC-BACKEND-01.md 3절.
 * 결과는 허용 목록 notice 코드로만 돌려준다. 키 값은 주소·로그·응답에 싣지 않는다.
 */
import { redirect } from "next/navigation";
import { deleteApiKey, saveApiKey } from "@/server/distribution/api-keys/service";

const PAGE = "/admin/distribution/connections";

export async function saveApiKeyAction(formData: FormData): Promise<void> {
  const notice = await saveApiKey(formData.get("provider"), formData.get("value"));
  redirect(`${PAGE}?notice=${notice}`);
}

export async function deleteApiKeyAction(formData: FormData): Promise<void> {
  const notice = await deleteApiKey(formData.get("provider"), formData.get("confirm"));
  redirect(`${PAGE}?notice=${notice}`);
}
