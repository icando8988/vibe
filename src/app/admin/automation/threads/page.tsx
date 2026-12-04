import { collectTopicsAction } from "@/app/admin/automation/threads/actions";
import { ThreadsAutomationView } from "@/app/admin/automation/threads/threads-automation-view";
import { collectNotice } from "@/app/admin/automation/threads/threads-automation-model";
import { getThreadsAutomationStatus } from "@/server/distribution/automation/threads/service";

export const dynamic = "force-dynamic";

export default async function ThreadsCollectionPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; count?: string; dup?: string }>;
}) {
  const [result, params] = await Promise.all([getThreadsAutomationStatus(), searchParams]);
  return (
    <ThreadsAutomationView
      result={result}
      notice={collectNotice(params.notice, params.count, params.dup)}
      collectAction={collectTopicsAction}
      embedded
    />
  );
}
