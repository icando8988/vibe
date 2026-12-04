import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/app/admin/automation/blog/_utils/supabase/admin'
import { checkProgramAccessApi } from '@/app/admin/automation/blog/_utils/access'
import { newsblurLogin } from '@/app/admin/automation/blog/_utils/ai/collector'
import { loadNewsblurKeyring, sealNewsblurPassword, NEWSBLUR_KEY_MISSING } from '@/app/admin/automation/blog/_utils/newsblurSecret'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

/** NewsBlur 계정을 연결한다 (저장 전에 실제로 로그인이 되는지 먼저 확인한다). */
export async function POST(request: NextRequest) {
  const access = await checkProgramAccessApi()
  if (!access.allowed) {
    return NextResponse.json({ error: access.error }, { status: access.status })
  }
  const user = access.user

  const body = await request.json()
  const username = String(body.username ?? '').trim()
  const password = String(body.password ?? '').trim()
  if (!username || !password) {
    return NextResponse.json({ error: '아이디와 비밀번호를 모두 입력해주세요.' }, { status: 400 })
  }

  const keyring = loadNewsblurKeyring()
  if (!keyring) {
    return NextResponse.json({ error: NEWSBLUR_KEY_MISSING }, { status: 503 })
  }

  try {
    await newsblurLogin(username, password)
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'NewsBlur 로그인 확인에 실패했습니다.' },
      { status: 400 },
    )
  }

  const supabase = createAdminClient()
  const { error } = await supabase
    .from('blog_newsblur_accounts')
    .upsert(
      { user_id: user.id, username, password_envelope: sealNewsblurPassword(keyring, user.id, username, password) },
      { onConflict: 'user_id' },
    )

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ success: true })
}

/** NewsBlur 계정 연결을 해제한다. */
export async function DELETE() {
  const access = await checkProgramAccessApi()
  if (!access.allowed) {
    return NextResponse.json({ error: access.error }, { status: access.status })
  }
  const user = access.user

  const supabase = createAdminClient()
  await supabase.from('blog_newsblur_accounts').delete().eq('user_id', user.id)

  return NextResponse.json({ success: true })
}
