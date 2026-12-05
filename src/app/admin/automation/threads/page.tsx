import Link from "next/link";
import { requireUser } from "@/kits/threads/lib/auth";
import { getThreadsAccountForUser } from "@/kits/threads/lib/threads/memberAccount";
import { createClient } from "@/kits/threads/lib/supabase/server";
import { Button } from "@/kits/threads/components/ui/Button";
import { StatusBadge } from "@/kits/threads/components/posts/StatusBadge";
import { dispatchScheduledPostsAction } from "@/kits/threads/lib/actions/posts";
import { splitIntoSentenceParagraphs } from "@/kits/threads/lib/formatProgramDescription";
import type { PostStatus } from "@/kits/threads/types/post";
import { IS_STANDALONE } from "@/kits/threads/lib/deployment";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export default async function DashboardPage() {
  const user = await requireUser();
  const supabase = await createClient();

  const [{ data: posts }, account, { data: program }] = await Promise.all([
    supabase
      .from("threads_posts")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false }),
    getThreadsAccountForUser(user.id),
    // 대시보드 상단 설명 박스 — AIMaster 루트의 프로그램 소개(메인 페이지 programs.description/
    // short_desc)를 그대로 가져와 보여준다(naver-cafe-poster에서 먼저 만든 패턴, 2026-09-13).
    // 이 프로젝트의 database.types.ts는 아직 programs 테이블을 포함하지 않아(루트 공용 테이블이라
    // 타입 재생성이 안 돼 있음) 결과 타입을 직접 지정한다.
    // 독립 운영(배포 키트)에는 AIMaster programs 표가 없다 — 소개 박스 없이 그린다.
    (IS_STANDALONE ? Promise.resolve({ data: null }) : supabase.from("programs").select("description, short_desc").eq("slug", "auto-threads-posting").maybeSingle()) as unknown as Promise<{
      data: { description: string | null; short_desc: string | null } | null;
    }>,
  ]);

  const counts: Record<PostStatus, number> = {
    draft: 0,
    scheduled: 0,
    publishing: 0,
    publish_unknown: 0,
    published: 0,
    failed: 0,
  };
  for (const post of posts ?? []) {
    counts[post.status] += 1;
  }

  const upcoming = (posts ?? [])
    .filter((p) => p.status === "scheduled")
    .sort((a, b) => (a.scheduled_at ?? "").localeCompare(b.scheduled_at ?? ""))
    .slice(0, 5);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white tracking-tight">대시보드</h1>
          <p className="text-xs text-neutral-400 mt-0.5">Threads 자동 포스팅 현황 및 예약 스케줄 관리</p>
        </div>
        <div className="flex gap-2">
          <Link href="/admin/automation/threads/posts/new">
            <Button>새 게시글 작성</Button>
          </Link>
          <form action={dispatchScheduledPostsAction}>
            <Button type="submit" variant="secondary">
              예약 게시 실행
            </Button>
          </form>
        </div>
      </div>

      {(program?.description || program?.short_desc) && (
        <div className="rounded-2xl border border-neutral-800 bg-[#1f1f1f] p-5 shadow-sm">
          {splitIntoSentenceParagraphs(program.description || program.short_desc || "").map((sentence, i) => (
            <p key={i} className="mb-2 text-xs leading-relaxed text-neutral-300 last:mb-0">
              {sentence}
            </p>
          ))}
        </div>
      )}

      {/* 프로세스 분석 기반 사용방법 가이드 */}
      <div className="space-y-4 rounded-2xl border border-neutral-800 bg-[#1f1f1f] p-5 shadow-sm">
        <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <span>🚀 Threads 포스팅 자동화 4단계 사용 가이드</span>
          </h2>
          <Link href="/admin/automation/threads/guide" className="text-xs text-amber-400 hover:underline font-medium max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px]">
            전체 매뉴얼 보기 →
          </Link>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-3.5 space-y-2 hover:border-amber-500/40 transition-colors">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold px-2 py-0.5 text-[10px]">
                1단계
              </span>
              <span className="text-base">🔑</span>
            </div>
            <h3 className="font-bold text-xs text-white">
              <Link href="/admin/automation/threads/settings" className="hover:text-amber-400 transition-colors max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px]">
                API키 &amp; 계정 연동
              </Link>
            </h3>
            <p className="text-[11px] text-neutral-400 leading-relaxed">
              Threads 앱 ID/시크릿 및 OpenAI/Gemini 키 등록 후 쓰레드 계정을 연결합니다.
            </p>
          </div>

          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-3.5 space-y-2 hover:border-blue-500/40 transition-colors">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/30 font-bold px-2 py-0.5 text-[10px]">
                2단계
              </span>
              <span className="text-base">🔍</span>
            </div>
            <h3 className="font-bold text-xs text-white">
              <Link href="/admin/automation/threads/candidates" className="hover:text-blue-400 transition-colors max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px]">
                게시글 주제 수집
              </Link>
            </h3>
            <p className="text-[11px] text-neutral-400 leading-relaxed">
              아이디어 키워드, 뉴스 RSS를 등록하고 AI로 바이럴 캡션을 자동 생성합니다.
            </p>
          </div>

          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-3.5 space-y-2 hover:border-purple-500/40 transition-colors">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 font-bold px-2 py-0.5 text-[10px]">
                3단계
              </span>
              <span className="text-base">📝</span>
            </div>
            <h3 className="font-bold text-xs text-white">
              <Link href="/admin/automation/threads/posts/new" className="hover:text-purple-400 transition-colors max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px]">
                AI 글+이미지 조립
              </Link>
            </h3>
            <p className="text-[11px] text-neutral-400 leading-relaxed">
              500자 맞춤형 후킹 본문과 나노바나나 고화질 AI 이미지를 결합합니다.
            </p>
          </div>

          <div className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-3.5 space-y-2 hover:border-emerald-500/40 transition-colors">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold px-2 py-0.5 text-[10px]">
                4단계
              </span>
              <span className="text-base">⚡</span>
            </div>
            <h3 className="font-bold text-xs text-white">
              <Link href="/admin/automation/threads/posts" className="hover:text-emerald-400 transition-colors max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px]">
                즉시 / 예약 발행
              </Link>
            </h3>
            <p className="text-[11px] text-neutral-400 leading-relaxed">
              피크 시간에 맞춰 예약 발행하거나 즉시 Meta Threads로 전송합니다.
            </p>
          </div>
        </div>
      </div>

      {!account && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-300">
          ⚠️ Threads 계정이 연결되어 있지 않습니다.{" "}
          <Link href="/admin/automation/threads/settings" className="font-bold underline hover:text-white">
            계정 연결하러 가기 →
          </Link>
        </div>
      )}

      {/* 상태 통계 6개 카드 — 원본 5개에 '결과 확인 필요'(publish_unknown, 게시 재시도 0 결정 12-04)를 더해 6칸: 1400 이상 한 줄, 640~1399 3칸×2(그보다 좁은 화면에서 6칸이면 '결과 확인 필요'가 낱말 중간에서 꺾임 — 1024·1280 실측. 기준은 rem으로 써야 sm(40rem) 규칙 뒤에 놓여 이긴다 — px로 쓰면 앞에 놓여 3칸에 밀림), 휴대폰 2칸×3 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 min-[87.5rem]:grid-cols-6">
        {(Object.keys(counts) as PostStatus[]).map((status) => (
          <div key={status} className="rounded-xl border border-neutral-800 bg-[#1f1f1f] p-4">
            <div className="text-2xl font-bold text-white tracking-tight">{counts[status]}</div>
            <div className="mt-1">
              <StatusBadge status={status} />
            </div>
          </div>
        ))}
      </div>

      {/* 다가오는 예약 게시 목록 */}
      <div className="rounded-2xl border border-neutral-800 bg-[#1f1f1f] overflow-hidden">
        <div className="border-b border-neutral-800 p-4">
          <h2 className="text-xs font-bold text-white">다가오는 예약 게시</h2>
        </div>
        {upcoming.length === 0 ? (
          <p className="p-4 text-xs text-neutral-400">예약된 게시글이 없습니다.</p>
        ) : (
          <ul className="divide-y divide-neutral-800/80">
            {upcoming.map((post) => (
              <li key={post.id} className="flex items-center justify-between p-4 hover:bg-neutral-800/30 transition-colors">
                <div className="min-w-0 pr-4">
                  <Link href={`/admin/automation/threads/posts/${post.id}`} className="block truncate text-xs text-neutral-200 hover:text-white font-medium">
                    {post.content}
                  </Link>
                  <p className="mt-1 text-[11px] text-neutral-500">
                    {post.scheduled_at ? new Date(post.scheduled_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) : "-"}
                  </p>
                </div>
                <StatusBadge status={post.status} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
