import Link from "next/link";
import { requireProgramAccess } from "@/kits/wp/lib/access";
import { CollectorClient } from "@/kits/wp/components/collector/CollectorClient";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export default async function CollectorPage() {
  await requireProgramAccess();
  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
        <div>
          <span className="inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-extrabold text-blue-700">🧲 연료 탐사</span>
          <h1 className="mt-2 text-3xl font-black">글 수집</h1>
          <p className="mt-1 max-w-3xl text-sm text-[color:var(--muted)]">구글 뉴스 화제·웹 페이지·RSS·Perplexity 화제 검색·유튜브 쇼츠·내 메모에서 글감을 모아, 구글 검색에 맞춘 제목·요약·키워드로 정리합니다. 고른 글감으로 원고를 만들면 수집 원문이 사실 근거로 함께 들어갑니다.</p>
        </div>
        <Link href="/admin/automation/wp/write" className="lp-btn-ghost shrink-0 text-sm">✍️ 주제만으로 원고 만들기</Link>
      </div>
      <CollectorClient />
    </div>
  );
}
