import type { Metadata } from "next";
import { PageMain } from "@/app/_components/page-main";
import { publishGate } from "@/app/admin/publish/_view/shell";
import { listTistoryQueue } from "@/server/publish-hub/service";
import { readTistoryConnection } from "@/server/publish-hub/tistory-extension";
import { TISTORY_PATH, TistoryQueue, tistoryQueueCursor, type TistoryQueueResult } from "./_view/tistory-queue";

/**
 * 승인 관리자 전용 티스토리 입구. 이 사이트에서 블로그와 확장을 연결한다.
 */
export const metadata: Metadata = { title: "티스토리", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const TITLE = "티스토리";
const PAGE_SIZE = 50;
const BAND = { kicker: TITLE, photo: "adminRoadWide", position: "65% 48%", lead: "티스토리 자동포스팅과 수동 발행 대기 글을 확인합니다." } as const;

export default async function TistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await publishGate(TITLE, TISTORY_PATH, true);
  if ("page" in gate) return gate.page;
  const after = tistoryQueueCursor(await searchParams);
  const connection = readTistoryConnection(gate.actorId);
  let result: TistoryQueueResult;
  try {
    const r = await listTistoryQueue({ actorId: gate.actorId, limit: PAGE_SIZE, after });
    result = r.ok ? { ok: true, rows: r.data.rows, total: r.data.total, next: r.data.nextCursor, paged: after !== null } : { ok: false, message: r.message };
  } catch {
    result = { ok: false, message: "잠시 뒤 다시 열어 주세요." };
  }
  return (
    <PageMain title={TITLE} band={BAND}>
      <TistoryQueue result={result} connection={await connection} />
    </PageMain>
  );
}
