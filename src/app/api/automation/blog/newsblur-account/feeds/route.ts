import { NextResponse } from 'next/server'
import { createAdminClient } from '@/app/admin/automation/blog/_utils/supabase/admin'
import { checkProgramAccessApi } from '@/app/admin/automation/blog/_utils/access'
import { newsblurLogin, fetchNewsblurFeeds } from '@/app/admin/automation/blog/_utils/ai/collector'
import { loadNewsblurKeyring, openNewsblurPassword, NEWSBLUR_KEY_MISSING, NEWSBLUR_RECONNECT } from '@/app/admin/automation/blog/_utils/newsblurSecret'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

/** 연결된 NewsBlur 계정의 구독 피드 목록을 가져온다. */
export async function GET() {
  const access = await checkProgramAccessApi()
  if (!access.allowed) {
    return NextResponse.json({ error: access.error }, { status: access.status })
  }
  const user = access.user

  const supabase = createAdminClient()
  const { data: account } = await supabase
    .from('blog_newsblur_accounts')
    .select('username, password_envelope')
    .eq('user_id', user.id)
    .maybeSingle()

  if (!account) {
    return NextResponse.json({ connected: false, feeds: [] })
  }

  const keyring = loadNewsblurKeyring()
  const password = keyring ? openNewsblurPassword(keyring, user.id, account.username, account.password_envelope) : null
  if (!password) {
    return NextResponse.json({ connected: true, username: account.username, feeds: [], error: keyring ? NEWSBLUR_RECONNECT : NEWSBLUR_KEY_MISSING })
  }

  try {
    const sessionCookie = await newsblurLogin(account.username, password)
    const feeds = await fetchNewsblurFeeds(sessionCookie)
    return NextResponse.json({ connected: true, username: account.username, feeds })
  } catch (err) {
    return NextResponse.json({
      connected: true,
      username: account.username,
      feeds: [],
      error: err instanceof Error ? err.message : 'NewsBlur 구독 피드 목록을 불러오지 못했습니다.',
    })
  }
}
