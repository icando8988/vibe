import Link from "next/link";
import { requireProgramAccess } from "@/kits/wp/lib/access";
import { getWordpressConnectionSummary } from "@/kits/wp/lib/connections";
import { bloggerStatus } from "@/kits/wp/lib/googleConnect";
import { BloggerConnectCard } from "@/kits/wp/components/connect/BloggerConnectCard";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export default async function ConnectPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireProgramAccess();
  const sp = await searchParams;
  const [connection, blogger] = await Promise.all([getWordpressConnectionSummary(user.id), bloggerStatus(user.id)]);
  return (
    <div className="wp-connect grid gap-5 lg:grid-cols-2">
      <section className="lp-card min-w-0 space-y-3">
        <h1 className="text-3xl font-black">워드프레스 연결</h1>
        <p className="wp-connect-address">{connection ? `저장된 사이트: ${connection.address}` : "저장된 워드프레스 연결이 없습니다."}</p>
        <Link className="lp-btn" href="/admin/publish/settings">발행 허브에서 연결 설정</Link>
      </section>
      {/* 키트 원본의 구글 블로그 연결(2026-12-12 되살림). 연결은 내 계정에 저장돼 다른 채널 프로그램도 같이 쓴다. */}
      <BloggerConnectCard
        key={`${sp.google ?? ""}-${sp.google_error ?? ""}`}
        initial={blogger}
        result={{ ok: sp.google === "connected" ? "connected" : undefined, error: typeof sp.google_error === "string" ? sp.google_error : undefined }}
      />
    </div>
  );
}
