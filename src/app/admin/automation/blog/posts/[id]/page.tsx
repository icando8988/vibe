'use client'

/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/set-state-in-effect -- 블로그 키트 v1.07 원본 그대로 옮김(2026-12-04 이식, 동작 유지) */
import { useEffect, useState, useMemo, useCallback } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/app/admin/automation/blog/_utils/supabase/client'
import { getBlogBasePath } from '@/app/admin/automation/blog/_utils/basePath'
import { stripImageGenerationSchema, removeImagePromptSection } from '@/app/admin/automation/blog/_utils/stripImageSchema'
import NaverCategoryPicker from '@/app/admin/automation/blog/_components/NaverCategoryPicker'
import SendToWorkspaceButton from '@/app/admin/automation/blog/_components/SendToWorkspaceButton'
import type { NaverCategory } from '@/app/admin/automation/blog/_utils/naverCategory'

import { APP_TITLE, EXTENSION_ENABLED, IS_STANDALONE, MAIN_SITE_URL } from '@/app/admin/automation/blog/_lib/deployment'

/* ------------------------------------------------------------------ */
/*  HTML5 Canvas Image Compression Helper                              */
/* ------------------------------------------------------------------ */
async function compressBase64Image(dataUrl: string, maxWidth = 1000, quality = 0.75): Promise<string> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(dataUrl)
      return
    }
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      let width = img.width
      let height = img.height

      if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width)
        width = maxWidth
      }

      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height

      const ctx = canvas.getContext('2d')
      if (!ctx) {
        resolve(dataUrl)
        return
      }

      ctx.drawImage(img, 0, 0, width, height)
      const compressedDataUrl = canvas.toDataURL('image/jpeg', quality)
      resolve(compressedDataUrl)
    }
    img.onerror = () => resolve(dataUrl)
    img.src = dataUrl
  })
}

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */
interface Category {
  id: number
  name: string
  slug: string
}

interface Author {
  id: number
  name: string
  role: string
  avatar_url: string | null
}

interface Post {
  id: number
  title: string
  excerpt: string
  content: string
  published_at: string
  reading_minutes: number
  author_id: number
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */
function formatFullDate(dateStr: string): string {
  const d = new Date(dateStr)
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`
}

function getInitials(name: string): string {
  const parts = name.split(' ')
  if (parts.length >= 2) return (parts[0]![0]! + parts[1]![0]!).toUpperCase()
  return name.slice(0, 2).toUpperCase()
}

const COVER_GRADIENTS: Record<string, string> = {
  React: 'linear-gradient(135deg, #60a5fa, #1d4ed8)',
  아키텍처: 'linear-gradient(135deg, #818cf8, #4338ca)',
  Rust: 'linear-gradient(135deg, #f87171, #b91c1c)',
  DevOps: 'linear-gradient(135deg, #34d399, #047857)',
  Kubernetes: 'linear-gradient(135deg, #22d3ee, #0e7490)',
  TypeScript: 'linear-gradient(135deg, #60a5fa, #1e40af)',
  성능: 'linear-gradient(135deg, #fbbf24, #b45309)',
  JavaScript: 'linear-gradient(135deg, #fde047, #a16207)',
  Go: 'linear-gradient(135deg, #2dd4bf, #0f766e)',
  Docker: 'linear-gradient(135deg, #818cf8, #3730a3)',
  데이터베이스: 'linear-gradient(135deg, #c4b5fd, #6d28d9)',
  보안: 'linear-gradient(135deg, #f9a8d4, #be185d)',
}
const DEFAULT_GRADIENT = 'linear-gradient(135deg, #94a3b8, #334155)'

/* ------------------------------------------------------------------ */
/*  Main Component                                                     */
/* ------------------------------------------------------------------ */
export default function PostDetailPage() {
  const params = useParams()
  const rawId = Array.isArray(params?.id) ? params.id[0] : params?.id
  const postId = rawId ? Number(rawId) : NaN
  const supabase = useMemo(() => createClient(), [])

  const [post, setPost] = useState<Post | null>(null)
  const [author, setAuthor] = useState<Author | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)

  const [userEmail, setUserEmail] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [compressing, setCompressing] = useState(false)
  // 네이버 입력기로 보내기(BLOG 크롬 확장 목록에 올리기, 2026-10-01)
  const [handoffState, setHandoffState] = useState<'idle' | 'sending' | 'sent'>('idle')
  // 네이버 카테고리(v1.57): 확장이 읽어 온 내 네이버 카테고리 중 고른 것. 글과 함께 확장으로 보낸다.
  const [naverCategory, setNaverCategory] = useState<NaverCategory | null>(null)

  // 고화질 이미지 라이트박스 팝업 상태
  const [selectedImage, setSelectedImage] = useState<string | null>(null)
  const [selectedAlt, setSelectedAlt] = useState<string>('')

  // ESC 키로 이미지 팝업 닫기
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedImage(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // 본문 내 이미지 클릭 (라이트박스) 및 프롬프트 복사 버튼 이벤트 위임 핸들러
  const handleContentClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement

    // 1. 프롬프트 복사 버튼 클릭 감지 (이벤트 위임)
    const copyBtn = (target.tagName === 'BUTTON' ? target : target.closest('button')) as HTMLButtonElement | null
    if (
      copyBtn &&
      (copyBtn.innerText.includes('프롬프트 복사') ||
        copyBtn.innerText.includes('복사완료') ||
        copyBtn.getAttribute('data-copy-btn') === 'true')
    ) {
      e.stopPropagation()
      e.preventDefault()

      let codeText = ''

      // 탐색 A: 버튼의 부모 flex나 wrapper 구조에서 다음 sibling 의 code 태그 탐색
      const flexDiv = copyBtn.closest('.flex') || copyBtn.parentElement
      if (flexDiv) {
        let sib: Element | null = flexDiv.nextElementSibling
        while (sib && !codeText) {
          const codeEl = sib.querySelector('code') || (sib.tagName === 'CODE' ? sib : null)
          if (codeEl) {
            codeText = (codeEl as HTMLElement).innerText || codeEl.textContent || ''
            break
          }
          sib = sib.nextElementSibling
        }
      }

      // 탐색 B: 부모 컨테이너 안의 code 태그
      if (!codeText) {
        const container = copyBtn.closest('div') || copyBtn.parentElement
        if (container) {
          const codeEl = container.querySelector('code')
          if (codeEl) {
            codeText = codeEl.innerText || codeEl.textContent || ''
          }
        }
      }

      // 탐색 C: 전체 post-content 내에서 버튼 직후에 나오는 code
      if (!codeText && e.currentTarget) {
        const allCodes = Array.from((e.currentTarget as HTMLElement).querySelectorAll('code'))
        for (const code of allCodes) {
          if (copyBtn.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING) {
            codeText = code.innerText || code.textContent || ''
            break
          }
        }
      }

      if (codeText) {
        const textToCopy = codeText.trim()
        const doCopy = async () => {
          try {
            if (navigator.clipboard && window.isSecureContext) {
              await navigator.clipboard.writeText(textToCopy)
            } else {
              const textArea = document.createElement('textarea')
              textArea.value = textToCopy
              textArea.style.position = 'fixed'
              textArea.style.left = '-999999px'
              document.body.appendChild(textArea)
              textArea.focus()
              textArea.select()
              document.execCommand('copy')
              textArea.remove()
            }
            const origText = copyBtn.innerText
            copyBtn.innerText = '✓ 복사완료!'
            copyBtn.classList.add('bg-emerald-600', 'text-white')
            setTimeout(() => {
              copyBtn.innerText = '📋 프롬프트 복사'
              copyBtn.classList.remove('bg-emerald-600', 'text-white')
            }, 2000)
          } catch (err) {
            console.error('Clipboard copy failed:', err)
            alert('복사 중 오류가 발생했습니다.')
          }
        }
        doCopy()
      } else {
        alert('복사할 프롬프트를 찾을 수 없습니다.')
      }
      return
    }

    // 2. 이미지 클릭 감지 (라이트박스)
    if (target.tagName === 'IMG') {
      const src = target.getAttribute('src')
      const alt = target.getAttribute('alt') || ''
      if (src) {
        setSelectedImage(src)
        setSelectedAlt(alt)
      }
    }
  }

  /* ---- Fetch post + relations ---- */
  const fetchPost = useCallback(async () => {
    if (!postId || isNaN(postId)) return

    try {
      setLoading(true)

      // 로그인·이용 권한·소유자를 확인하는 API를 편집 화면과 함께 사용합니다.
      const apiRes = await fetch(`/api/automation/blog/posts/${postId}`, { cache: 'no-store' })
      if (!apiRes.ok) {
        setPost(null)
        setNotFound(true)
        return
      }
      const apiJson = await apiRes.json()
      if (!apiJson.success || !apiJson.data) {
        setPost(null)
        setNotFound(true)
        return
      }
      const d = apiJson.data
      setPost({ ...d, published_at: d.published_at || d.created_at, author_id: d.blog_authors?.id })
      setAuthor(d.blog_authors ?? null)
      setCategories((d.blog_post_categories ?? []).map((pc: { blog_categories: Category | null }) => pc.blog_categories).filter(Boolean))
      setNotFound(false)

    } catch (err) {
      console.error('[FetchPost Error]:', err)
      setNotFound(true)
    } finally {
      setLoading(false)
    }
  }, [postId])

  useEffect(() => {
    if (postId && !isNaN(postId)) {
      fetchPost()
    } else if (rawId === 'undefined' || (rawId && isNaN(postId))) {
      setNotFound(true)
      setLoading(false)
    }
  }, [fetchPost, postId, rawId])

  /* ---- Auth state ---- */
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setUserEmail(data.user?.email ?? null)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserEmail(session?.user?.email ?? null)
    })
    return () => sub.subscription.unsubscribe()
  }, [supabase])

  const coverGradient = categories[0]
    ? COVER_GRADIENTS[categories[0].name] ?? DEFAULT_GRADIENT
    : DEFAULT_GRADIENT

  /* ------------------------------------------------------------------ */
  /*  Render                                                             */
  /* ------------------------------------------------------------------ */
  return (
    <div className="flex flex-col min-h-screen">
      {/* =================== HEADER =================== */}
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-[var(--border)]">
        <div className="max-w-[1200px] mx-auto px-6 h-[60px] flex items-center justify-between gap-4">
          <Link href={getBlogBasePath() || '/'} className="text-xl font-black text-indigo-600 hover:text-indigo-500 no-underline transition-colors">{APP_TITLE}</Link>

          <div className="flex items-center gap-3 flex-shrink-0">
            {MAIN_SITE_URL && (
            <a
              href={`${MAIN_SITE_URL}/programs`}
              className="text-xs font-medium text-zinc-500 hover:text-zinc-900 transition-colors hidden sm:inline"
            >
              ← 다른 프로그램 보기
            </a>
            )}
            <Link href={getBlogBasePath() || '/'} className="p-2 text-zinc-500 hover:text-zinc-900 transition-colors" aria-label="검색">
              <svg className="w-4 h-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
              </svg>
            </Link>
            {userEmail ? (
              <>
                <Link href={`${getBlogBasePath()}/write/ai-form`} className="text-sm font-semibold text-white bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-4 py-2 rounded-lg no-underline transition-colors">글쓰기</Link>
                <Link href="/admin/automation/blog/dashboard" className="text-sm font-medium text-zinc-600 hover:text-zinc-900 no-underline max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px] transition-colors">
                  {userEmail}
                </Link>
              </>
            ) : (
              <>
                <Link href="/login" className="text-sm font-medium text-zinc-600 hover:text-zinc-900 no-underline max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px] transition-colors">로그인</Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* =================== MAIN CONTENT =================== */}
      <main className="flex-1 max-w-[760px] w-full mx-auto px-6 py-10">
        {loading ? (
          <div className="space-y-4">
            <div className="skeleton h-8 w-3/4"></div>
            <div className="skeleton h-5 w-1/3"></div>
            <div className="skeleton h-64 w-full"></div>
            <div className="skeleton h-5 w-full"></div>
            <div className="skeleton h-5 w-full"></div>
          </div>
        ) : notFound || !post ? (
          <div className="text-center py-24">
            <p className="text-zinc-500 text-lg mb-4">게시글을 찾을 수 없습니다.</p>
            <Link href={getBlogBasePath() || '/'} className="text-[var(--primary)] font-semibold no-underline hover:underline">
              홈으로 돌아가기
            </Link>
          </div>
        ) : (
          <>
            {/* Back link */}
            <Link href={getBlogBasePath() || '/'} className="inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-900 no-underline mb-6 transition-colors">
              <svg className="w-4 h-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth="2" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18" />
              </svg>
              목록으로
            </Link>

            {/* Title */}
            {/* 📂 등록된 카테고리 뱃지 (제목 바로 위 노출) */}
            {categories.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap mb-3.5">
                {categories.map((cat) => (
                  <Link
                    key={cat.id}
                    href={`${getBlogBasePath() || '/'}?category=${encodeURIComponent(cat.slug)}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-blue-600 text-white shadow-sm hover:bg-blue-700 transition-all no-underline cursor-pointer"
                  >
                    <span>📂</span>
                    <span>{cat.name}</span>
                  </Link>
                ))}
              </div>
            )}
            <h1 className="text-2xl sm:text-3xl font-extrabold text-zinc-900 tracking-tight leading-snug mb-4">
              {post.title}
            </h1>

            {/* Author + meta + Action Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 mb-5 pb-4 border-b border-zinc-100">
              <div className="flex shrink-0 items-center gap-3">
                {author && (
                  <>
                    <div className="avatar-circle">{getInitials(author.name)}</div>
                    <div>
                      <p className="text-sm font-semibold text-zinc-800 leading-tight">{author.name}</p>
                      <p className="text-xs whitespace-nowrap text-zinc-400">
                        {author.role} · {formatFullDate(post.published_at)} · {post.reading_minutes}분 읽기
                      </p>
                    </div>
                  </>
                )}
              </div>

              {/* 포스트 관리 (본문 복사 / 수정 / 삭제) 버튼 */}
              <div className="flex flex-wrap items-center gap-2 sm:ml-auto [&>*]:shrink-0 [&>*]:whitespace-nowrap">
                <button
                  disabled={compressing}
                  onClick={async () => {
                    if (!post || compressing) return
                    try {
                      setCompressing(true)
                      let rawContent = post.content || ''

                      // ★ 본문 복사 전 하단 프롬프트 및 API 요청 스키마 구역 전면 정제 (티스토리/블로그 붙여넣기 전용)
                      const promptSectionIdx = rawContent.search(/(<h[1-6][^>]*>[^<]*🎨\s*생성\s*이미지|<hr[^>]*>\s*<h[1-6][^>]*>[^<]*🎨|🎨\s*생성\s*이미지\s*AI\s*프롬프트)/i)
                      if (promptSectionIdx !== -1) {
                        let cleanCutIdx = promptSectionIdx
                        const priorHr = rawContent.lastIndexOf('<hr', promptSectionIdx)
                        if (priorHr !== -1 && promptSectionIdx - priorHr < 100) {
                          cleanCutIdx = priorHr
                        }
                        rawContent = rawContent.slice(0, cleanCutIdx).trim()
                      }

                      // 1. 인라인 자바스크립트(onclick=...) 정제
                      rawContent = rawContent.replace(/onclick="[^"]*"/gi, '')

                      // 사이트 화면용 이미지 설명("📷 … (클릭하여 고화질 확대)")은 내 블로그에 붙여 넣으면 동작하지 않으므로 뺀다(편집기로 저장한 글은 <p>로 남는다)
                      rawContent = rawContent
                        .replace(/<figcaption[^>]*>[\s\S]*?<\/figcaption>/gi, '')
                        .replace(/<p[^>]*>\s*📷[^<]*클릭하여 고화질 확대\)\s*<\/p>/g, '')

                      // 2. Base64 이미지 바이너리 추출 및 HTML5 Canvas 스마트 압축 (4MB -> 250KB)
                      const dataUrlMatches: string[] = []
                      rawContent.replace(/data:image\/[^;]+;base64,[A-Za-z0-9+/=]+/g, (m) => {
                        dataUrlMatches.push(m)
                        return m
                      })

                      let compressedContent = rawContent

                      if (dataUrlMatches.length > 0) {
                        for (let idx = 0; idx < dataUrlMatches.length; idx++) {
                          const originalSrc = dataUrlMatches[idx]!
                          const compressedSrc = await compressBase64Image(originalSrc, 1000, 0.75)
                          compressedContent = compressedContent.split(originalSrc).join(compressedSrc)
                        }
                      }

                      const plainText = compressedContent
                        .replace(/<figcaption[^>]*>.*?<\/figcaption>/gi, '')
                        .replace(/<[^>]+>/g, '')
                        .replace(/\n{3,}/g, '\n\n')
                        .trim()

                      if (navigator.clipboard && window.ClipboardItem) {
                        const htmlBlob = new Blob([compressedContent], { type: 'text/html' })
                        const textBlob = new Blob([plainText], { type: 'text/plain' })
                        const item = new ClipboardItem({
                          'text/html': htmlBlob,
                          'text/plain': textBlob,
                        })
                        await navigator.clipboard.write([item])
                      } else {
                        await navigator.clipboard.writeText(compressedContent)
                      }

                      setCompressing(false)
                      setCopied(true)
                      setTimeout(() => setCopied(false), 3000)
                    } catch (err) {
                      console.error('[Copy Error]:', err)
                      setCompressing(false)
                      try {
                        const simpleText = (post.content || '').replace(/<[^>]+>/g, '').trim()
                        await navigator.clipboard.writeText(simpleText)
                        setCopied(true)
                        setTimeout(() => setCopied(false), 3000)
                      } catch {
                        alert('본문 복사 중 오류가 발생했습니다.')
                      }
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer shadow-sm ${
                    compressing
                      ? 'bg-amber-700 text-white animate-pulse'
                      : copied
                      ? 'bg-emerald-700 text-white shadow-emerald-200 font-extrabold'
                      : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-100'
                  }`}
                >
                  {compressing ? '⏳ 이미지 750KB 압축 중...' : copied ? '✓ 본문 & 이미지 복사 완료! (Ctrl+V로 붙여넣으세요)' : '📋 본문 복사하기'}
                </button>
                {EXTENSION_ENABLED && <button
                  disabled={handoffState === 'sending'}
                  onClick={async () => {
                    setHandoffState('sending')
                    try {
                      const res = await fetch(`/api/automation/blog/posts/${post.id}/extension-handoff`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category: naverCategory }) })
                      const json = await res.json().catch(() => ({}))
                      if (!res.ok) throw new Error(json.error || '네이버 입력기로 보내기에 실패했습니다.')
                      setHandoffState('sent')
                      alert(`네이버 입력기로 보냈습니다.
확장 프로그램이 연결돼 있으면 ${json.autoStartMinutes ?? 30}분 안에 네이버 글쓰기 화면을 새로 열어 자동으로 입력을 시작합니다. (마지막 발행은 직접 누르세요.)
30분 안에 시작되지 않았거나 입력에 실패하면 이 화면에서 다시 보내 주세요.
(확장 설치·연결은 설정 페이지에서 할 수 있습니다.)`)
                    } catch (err: any) {
                      setHandoffState('idle')
                      alert(err?.message || '네이버 입력기로 보내기에 실패했습니다.')
                    }
                  }}
                  title="BLOG 크롬 확장으로 네이버 블로그 글쓰기 화면에 입력합니다(마지막 발행은 직접)"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg transition-all cursor-pointer shadow-sm disabled:opacity-60"
                >
                  {handoffState === 'sending' ? '⏳ 보내는 중...' : handoffState === 'sent' ? '✓ 네이버 입력기로 보냄' : '🧩 네이버 입력기로 보내기'}
                </button>}
                {!IS_STANDALONE && <SendToWorkspaceButton postId={post.id} />}
                <Link
                  href={`${getBlogBasePath()}/posts/${post.id}/edit`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 text-xs font-semibold rounded-lg border border-slate-200 transition-all cursor-pointer no-underline shadow-sm"
                >
                  ✏️ 수정
                </Link>
                <button
                  onClick={async () => {
                    if (confirm('정말로 이 게시글을 삭제하시겠습니까?\n삭제 후에는 복구할 수 없습니다.')) {
                      try {
                        const res = await fetch(`/api/automation/blog/posts/${post.id}`, { method: 'DELETE' })
                        const json = await res.json()
                        if (res.ok && json.success) {
                          alert('게시글이 성공적으로 삭제되었습니다.')
                          window.location.replace(getBlogBasePath() || '/')
                        } else {
                          alert(json.error || '게시글 삭제에 실패했습니다.')
                        }
                      } catch {
                        alert('서버 통신 중 오류가 발생했습니다.')
                      }
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-red-50 text-slate-700 hover:text-red-700 text-xs font-semibold rounded-lg border border-slate-200 transition-all cursor-pointer shadow-sm"
                >
                  🗑️ 삭제
                </button>
              </div>
              {EXTENSION_ENABLED && (
              <div className="w-full border-t border-zinc-100 pt-3">
                <NaverCategoryPicker value={naverCategory} onChange={setNaverCategory} disabled={handoffState === 'sending'} />
              </div>
              )}
            </div>

            {/* Category tags */}
            {categories.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap mb-6">
                {categories.map((cat) => (
                  <span key={cat.id} className="category-tag" data-category={cat.name}>
                    {cat.name}
                  </span>
                ))}
              </div>
            )}

            {/* Cover Box Removed - Real Photorealistic AI Header Image render in post-content */}

            {/* Content (클릭 시 라이트박스 팝업 연동) */}
            <div
              className="post-content"
              onClick={handleContentClick}
              dangerouslySetInnerHTML={{ __html: stripImageGenerationSchema(removeImagePromptSection(post.content)) }}
            />

          </>
        )}
      </main>

      {/* =================== LIGHTBOX POPUP MODAL =================== */}
      {selectedImage && (
        <div
          className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-4 sm:p-6 animate-fade-in cursor-zoom-out"
          onClick={() => setSelectedImage(null)}
        >
          {/* Top Bar */}
          <div className="w-full max-w-5xl flex items-center justify-between text-white/80 mb-3 px-2">
            <span className="text-xs font-medium text-slate-300 truncate max-w-[80%]">
              📷 {selectedAlt || '고화질 AI 원본 이미지'}
            </span>
            <button
              type="button"
              onClick={() => setSelectedImage(null)}
              className="text-xs font-semibold bg-white/20 hover:bg-white/30 text-white px-3 py-1.5 rounded-full transition-colors backdrop-blur flex items-center gap-1 cursor-pointer"
            >
              <span>✕ 닫기 (Esc)</span>
            </button>
          </div>

          {/* Image Container */}
          <div
            className="relative max-w-5xl max-h-[85vh] flex items-center justify-center overflow-hidden rounded-2xl border border-white/10 shadow-2xl bg-black/40"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={selectedImage}
              alt={selectedAlt || '고화질 원본 이미지'}
              className="max-w-full max-h-[85vh] object-contain select-none transition-all duration-200"
            />
          </div>

          <p className="text-slate-400 text-xs mt-3 font-medium">
            💡 바깥 영역 클릭 또는 ESC 키로 닫으실 수 있습니다
          </p>
        </div>
      )}
    </div>
  )
}
