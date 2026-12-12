import { notFound } from "next/navigation";
import { requireProgramAccess } from "@/kits/wp/lib/access";
import { createClient } from "@/kits/wp/lib/supabase/server";
import { DraftEditor, type EditablePost } from "@/kits/wp/components/draft/DraftEditor";
import { STATUS_LABEL, PLATFORM_LABEL } from "@/kits/wp/lib/dashboard";
import { getBloggerConnectionSummary, getWordpressConnectionSummary } from "@/kits/wp/lib/connections";
import { READ_FAIL_HEAD, READ_FAIL_SKIPPED, READ_FAIL_REASON } from "@/kits/wp/lib/readFailCopy";
import { KitLinkSlot } from "@/app/admin/publish/_source/kit-link-slot";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

const requestTime = () => Date.now();

export default async function PostPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireProgramAccess();
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  // 회원 세션으로 읽는다(RLS: 본인 원고만)
  const supabase = await createClient();
  const { data } = await supabase.from("wba_posts").select("id, platform, status, title, excerpt, slug, tags, html, images, updated_at, remote_id, remote_url, scheduled_at, error_detail, expires_at").eq("id", id).maybeSingle();
  if (!data) notFound();
  const post: EditablePost = { id: data.id, platform: data.platform === "blogger" ? "blogger" : "wordpress", status: data.status, title: data.title, excerpt: data.excerpt ?? "", slug: data.slug ?? "", tags: data.tags ?? [], html: data.html, images: (Array.isArray(data.images) ? data.images : []) as EditablePost["images"] };
  // 연결 상태와 검색 미리보기용 실제 블로그 주소(키트 원본 그대로 글의 플랫폼별, 구글 블로그는 고른 블로그가 있어야 연결됨)
  const connection = post.platform === "wordpress" ? await getWordpressConnectionSummary(user.id) : await getBloggerConnectionSummary(user.id);
  const connected = post.platform === "wordpress" ? !!connection : !!connection?.address;
  const siteUrl = connection?.address || null;
  const publish = { id: data.id, platform: post.platform, status: data.status, remoteId: data.remote_id, remoteUrl: data.remote_url, scheduledAt: data.scheduled_at, errorDetail: data.error_detail, expiresAt: data.expires_at ?? null, renderedAt: requestTime() };
  const [label, cls] = STATUS_LABEL[post.status] ?? [post.status, "lp-tag-idle"];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-3xl font-black">원고 편집</h1>
        <span className={`lp-tag ${cls}`}>{label}</span>
        <span className={`lp-tag ${post.platform === "wordpress" ? "lp-tag-wp" : "lp-tag-blogger"}`}>{PLATFORM_LABEL[post.platform]}</span>
      </div>
      {sp.skipped && <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{READ_FAIL_HEAD} {READ_FAIL_SKIPPED} {READ_FAIL_REASON}</p>}
      {post.platform === "wordpress" && <KitLinkSlot channel="wordpress" kitPostId={post.id} />}
      <DraftEditor key={data.updated_at} post={post} publish={publish} connected={connected} siteUrl={siteUrl} />
    </div>
  );
}
