"use server";

/**
 * 쓰레드 자동화 T1 서버 동작 — 글감 수집. 결과는 허용 목록 notice와 개수만 주소에 싣는다(원천 주소·글 내용 없음).
 */
import { redirect } from "next/navigation";
import { collectTopics } from "@/server/distribution/automation/threads/service";

const PAGE = "/admin/automation/threads";

export async function collectTopicsAction(formData: FormData): Promise<void> {
  const r = await collectTopics(formData);
  const extra = r.notice === "collect_done" ? `&count=${r.created}&dup=${r.duplicates}` : "";
  redirect(`${PAGE}?notice=${r.notice}${extra}`);
}
