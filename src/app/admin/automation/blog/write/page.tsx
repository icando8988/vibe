import { redirect } from 'next/navigation'

export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

export default function WriteRedirectPage() {
  redirect('/admin/automation/blog/write/ai-form')
  return null
}
