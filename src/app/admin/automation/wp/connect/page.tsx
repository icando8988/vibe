import Link from "next/link";
import { requireProgramAccess } from "@/kits/wp/lib/access";
import { getWordpressConnectionSummary } from "@/kits/wp/lib/connections";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export default async function ConnectPage() {
  const user = await requireProgramAccess();
  const connection = await getWordpressConnectionSummary(user.id);
  return (
    <section className="lp-card space-y-3">
      <h1 className="text-3xl font-black">워드프레스 연결</h1>
      <p>{connection ? `저장된 사이트: ${connection.address}` : "저장된 워드프레스 연결이 없습니다."}</p>
      <Link className="lp-btn" href="/admin/publish/settings">발행 허브에서 연결 설정</Link>
    </section>
  );
}
