import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/app/admin/automation/blog/_utils/supabase/admin'
import { checkProgramAccessApi } from '@/app/admin/automation/blog/_utils/access'
import { resolveApiKey } from '@/app/admin/automation/blog/_utils/apiKeys'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
// 글감 후보 만들기 AI 한도 240초(BE-LOGIN-AI-TIMEOUT)가 화면 한도 안에 들도록 300초로 둔다.
export const maxDuration = 300
import { searchPerplexityTrending, structureBlogCandidates, type BlogCandidateDraft } from '@/app/admin/automation/blog/_utils/ai/collector'

async function insertCandidates(
  supabase: ReturnType<typeof createAdminClient>,
  userId: string,
  sourceInput: string,
  drafts: BlogCandidateDraft[],
  categoryId: number | null,
) {
  const now = Date.now()
  const { error } = await supabase.from('blog_candidates').insert(
    drafts.map((d, i) => ({
      user_id: userId,
      source_type: 'perplexity' as const,
      source_input: sourceInput,
      title: d.title,
      summary: d.summary ?? '',
      keywords: d.keywords ?? [],
      category_id: categoryId,
      created_at: new Date(now - i).toISOString(),
    })),
  )
  if (error) throw new Error(error.message)
}

/** 방식 3: Perplexity — 시드 주제로 현재 트렌딩 앵글을 찾아 블로그 주제 후보를 생성한다. */
export async function POST(request: NextRequest) {
  const access = await checkProgramAccessApi()
  if (!access.allowed) {
    return NextResponse.json({ error: access.error }, { status: access.status })
  }
  const user = access.user

  const body = await request.json()
  const topic = String(body.topic ?? '').trim()
  const categoryId = body.categoryId ? Number(body.categoryId) : null
  if (!topic) {
    return NextResponse.json({ error: '주제를 입력해주세요.' }, { status: 400 })
  }

  try {
    const supabase = createAdminClient()
    const perplexityKey = (await resolveApiKey(supabase, user.id, 'perplexity')) ?? ''
    const openaiKey = (await resolveApiKey(supabase, user.id, 'openai')) ?? ''
    const trendText = await searchPerplexityTrending(topic, perplexityKey)
    const drafts = await structureBlogCandidates({ rawText: trendText, maxItems: 5, apiKey: openaiKey })
    await insertCandidates(supabase, user.id, topic, drafts, categoryId)
    return NextResponse.json({ success: true, count: drafts.length })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '알 수 없는 오류가 발생했습니다.' },
      { status: 500 },
    )
  }
}
