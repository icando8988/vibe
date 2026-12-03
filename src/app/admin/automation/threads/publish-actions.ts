"use server";

/**
 * 쓰레드 자동화 T2 서버 동작 — 지금 발행. 결과는 허용 목록 notice와 작업 id만 주소에 싣는다(본문·토큰·게시 주소 없음).
 * 돌아갈 화면: contentId가 올바르면 원고의 쓰레드 초안 화면, 아니면 쓰레드 자동화 화면.
 * 계약: BE-THREADS-AUTOMATION-CONTRACT-20261203-CC-BACKEND-01.md 6절.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { publishReturnUrl } from "@/server/distribution/automation/threads/publish-core";
import { publishThreadsNow } from "@/server/distribution/automation/threads/publish-service";

export async function publishThreadsNowAction(formData: FormData): Promise<void> {
  const r = await publishThreadsNow(formData);
  const url = publishReturnUrl(formData.get("contentId"), r.notice, r.jobId);
  revalidatePath(url.slice(0, url.indexOf("?")));
  redirect(url);
}
