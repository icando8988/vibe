import type { Metadata } from "next";
import { getThreadsAutomationStatus } from "@/server/distribution/automation/threads/service";
import { collectTopicsAction } from "./actions";
import { collectNotice } from "./threads-automation-model";
import { ThreadsAutomationView } from "./threads-automation-view";

export const metadata: Metadata = { title: "쓰레드 자동화", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * 쓰레드 자동화 T1(글감 수집). 승인 관리자 판정은 상태 함수와 서버 동작이 첫 줄에서 한다(Backend msg_b9b1d59ea76c):
 * 아니면 상태는 denied, 동작은 collect_denied. 화면은 그 결과만 그린다.
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [params, result] = await Promise.all([searchParams, getThreadsAutomationStatus()]);
  return <ThreadsAutomationView result={result} notice={collectNotice(params.notice, params.count, params.dup)} collectAction={collectTopicsAction} />;
}
