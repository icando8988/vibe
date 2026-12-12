import { requireProgramAccess } from "@/kits/wp/lib/access";
import { createAdminClient } from "@/kits/wp/lib/supabase/admin";
import { getMemberKey } from "@/kits/wp/lib/memberKeys";
import { getBloggerConnectionSummary, getWordpressConnectionSummary } from "@/kits/wp/lib/connections";
import { WriteForm } from "@/kits/wp/components/draft/WriteForm";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export default async function WritePage({ searchParams }: { searchParams: Promise<{ source?: string | string[] }> }) {
  const user = await requireProgramAccess();
  const raw = (await searchParams).source;
  const sourceId = typeof raw === "string" && /^[0-9a-f-]{36}$/i.test(raw) ? raw : null; // 글 수집에서 넘어온 글감(서버가 다시 확인)
  const admin = createAdminClient();
  const [key, connection, bloggerConnection] = await Promise.all([getMemberKey(admin, user.id, "anthropic"), getWordpressConnectionSummary(user.id), getBloggerConnectionSummary(user.id)]);
  return (
    <div className="space-y-6">
      <div>
        <span className="inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-extrabold text-blue-700">🛰 탑재물 준비</span>
        <h1 className="mt-2 text-3xl font-black">원고 만들기</h1>
        <p className="mt-1 text-sm text-[color:var(--muted)]">주제만 넣어도 구글 검색에 맞춘 제목·요약 설명·주소 이름·소제목·태그까지 만듭니다. 만든 뒤 편집 화면에서 고치고 발행합니다.</p>
      </div>
      <WriteForm sourceId={sourceId} hasKey={!!key} connected={{ wordpress: !!connection, blogger: !!bloggerConnection }} />
    </div>
  );
}
