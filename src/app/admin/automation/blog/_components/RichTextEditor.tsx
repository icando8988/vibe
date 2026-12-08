'use client'

/* eslint-disable @typescript-eslint/no-explicit-any -- 블로그 키트 v1.07 원본 그대로 옮김(2026-12-04 이식, 동작 유지) */
import { useEditor, useEditorState, EditorContent, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Underline } from '@tiptap/extension-underline'
import { Link } from '@tiptap/extension-link'
import { Image } from '@tiptap/extension-image'
import { TextAlign } from '@tiptap/extension-text-align'
import { Youtube } from '@tiptap/extension-youtube'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { Highlight } from '@tiptap/extension-highlight'
import { LibraryPicker } from '@/components/library/LibraryPicker'
import { KeepInLibrary } from '@/components/library/KeepInLibrary'
import { Color } from '@tiptap/extension-color'
import { TextStyle } from '@tiptap/extension-text-style'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient } from '@/app/admin/automation/blog/_utils/supabase/client'
import {
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Strikethrough,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Link as LinkIcon,
  Image as ImageIcon,
  createLucideIcon,
  Table as TableIcon,
  Highlighter,
  Minus,
  List,
  ListOrdered,
  Heading1,
  Heading2,
  Heading3,
  Code,
  Undo,
  Redo,
  Quote,
  Baseline,
  Sparkles,
} from 'lucide-react'

// lucide 1.x에서 브랜드 아이콘 Youtube가 빠졌다 — 원본 키트(lucide-react 0.563.0, ISC)의 youtube 아이콘 그림을 그대로 옮겨 같은 모양으로 그린다(2026-12-05).
const YoutubeIcon = createLucideIcon('youtube', [
  ['path', { d: 'M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17', key: '1q2vi4' }],
  ['path', { d: 'm10 15 5-3-5-3z', key: '1jp15x' }],
])

// kakao_auto_poster의 components/ui/RichTextEditor.tsx(Tiptap 기반, 이미지 업로드+YouTube
// 삽입)를 검토한 뒤 그대로 옮겨왔다(사용자 요청, 2026-09-16). blog는 이미지를 Supabase
// Storage에 올려 URL로 쓰는 대신 base64 data URI를 콘텐츠에 그대로 심는 기존 관행이 있어서
// (posts/[id]/edit/page.tsx의 replaceBase64WithImageTags·utils/news/imageGenerator.ts 참고),
// 카카오 버전과 달리 파일 업로드/AI 생성 이미지 모두 Storage 업로드 없이 base64로 바로
// 삽입한다 — 이 프로젝트의 기존 데이터 모델과 맞추기 위한 의도적인 차이다.
interface RichTextEditorProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  className?: string
}

function ToolbarButton({
  onClick,
  active,
  disabled,
  title,
  children,
}: {
  onClick: () => void
  active?: boolean
  disabled?: boolean
  title?: string
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`rounded p-1.5 transition-colors ${
        active ? 'bg-blue-100 text-blue-700' : 'text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900'
      } ${disabled ? 'cursor-not-allowed opacity-30' : ''}`}
    >
      {children}
    </button>
  )
}

function Divider() {
  return <div className="mx-1 h-5 w-px bg-neutral-200" />
}

// 첨부 이미지를 브라우저에서 Supabase Storage(post-images)로 바로 올리고 공개 주소를 돌려준다(2026-10-01).
// 서버를 거치지 않아 Vercel 요청 크기 한도(4.5MB)에 걸리지 않는다. 버킷 RLS가 "<본인 id>/..." 경로에만 쓰기를 허용한다
// (insta_auto_poster/src/lib/uploadImageClient.ts와 같은 방식). 예전엔 base64로 글 본문에 그대로 넣었다.
const MAX_ATTACH_SIZE = 10 * 1024 * 1024
async function uploadAttachedImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('이미지 파일만 첨부할 수 있습니다.')
  if (file.size > MAX_ATTACH_SIZE) throw new Error('이미지는 10MB 이하만 첨부할 수 있습니다.')
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) throw new Error('로그인이 필요합니다.')
  const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg')
  const path = `${user.id}/ai-auto-blog/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from('blog-post-images').upload(path, file, { contentType: file.type, upsert: false })
  if (error) throw new Error(error.message)
  return supabase.storage.from('blog-post-images').getPublicUrl(path).data.publicUrl
}

function Toolbar({ editor }: { editor: Editor }) {
  const [linkUrl, setLinkUrl] = useState('')
  const [showLinkInput, setShowLinkInput] = useState(false)
  const [youtubeUrl, setYoutubeUrl] = useState('')
  const [showYoutubeInput, setShowYoutubeInput] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [showColorPicker, setShowColorPicker] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [showAiImageInput, setShowAiImageInput] = useState(false)
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiError, setAiError] = useState<string | null>(null)
  const [isGeneratingImage, setIsGeneratingImage] = useState(false)
  // 본문에서 고른(클릭한) 그림의 주소. 선택이 바뀔 때마다 툴바를 다시 그린다(묶음 D 2단계)
  const selectedImageSrc = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const src = e?.isActive('image') ? e.getAttributes('image').src : null
      return typeof src === 'string' ? src : ''
    },
  })

  // 이 팝오버는 상위 <form> 안에 렌더링되므로, 여기서 또 <form action={...}>을 쓰면
  // HTML이 <form> 중첩을 허용하지 않아 브라우저가 조용히 폼을 깨버린다(kakao 버전과
  // 동일한 주의사항) — 그래서 폼 대신 버튼 onClick에서 fetch를 직접 호출한다.
  async function handleGenerateImage() {
    if (!aiPrompt.trim()) return
    setIsGeneratingImage(true)
    setAiError(null)
    try {
      const res = await fetch('/api/automation/blog/posts/generate-editor-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: aiPrompt }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || '이미지 생성에 실패했습니다.')
      }
      editor.chain().focus().setImage({ src: data.url }).run()
      setAiPrompt('')
      setShowAiImageInput(false)
    } catch (err: any) {
      setAiError(err?.message || '이미지 생성에 실패했습니다.')
    } finally {
      setIsGeneratingImage(false)
    }
  }

  const TEXT_COLORS = [
    { label: '기본', value: '' },
    { label: '검정', value: '#1f2937' },
    { label: '빨강', value: '#ef4444' },
    { label: '주황', value: '#f97316' },
    { label: '노랑', value: '#eab308' },
    { label: '초록', value: '#22c55e' },
    { label: '파랑', value: '#3b82f6' },
    { label: '보라', value: '#a855f7' },
    { label: '분홍', value: '#ec4899' },
    { label: '하늘', value: '#38bdf8' },
    { label: '회색', value: '#9ca3af' },
  ]

  const setLink = useCallback(() => {
    if (linkUrl) {
      const href = /^https?:\/\//i.test(linkUrl) ? linkUrl : `https://${linkUrl}`
      editor.chain().focus().setLink({ href, target: '_blank' }).run()
      setLinkUrl('')
    }
    setShowLinkInput(false)
  }, [editor, linkUrl])

  const handleImageFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0]
      if (!file) return
      setUploading(true)
      setUploadError(null)
      try {
        const url = await uploadAttachedImage(file)
        editor.chain().focus().setImage({ src: url }).run()
      } catch (err: any) {
        setUploadError('이미지를 올리지 못했습니다: ' + (err?.message || '오류'))
      } finally {
        setUploading(false)
        if (fileInputRef.current) fileInputRef.current.value = ''
      }
    },
    [editor],
  )

  const addYoutube = useCallback(() => {
    if (youtubeUrl) {
      editor.commands.setYoutubeVideo({ src: youtubeUrl, width: 640, height: 360 })
      setYoutubeUrl('')
    }
    setShowYoutubeInput(false)
  }, [editor, youtubeUrl])

  const addTable = useCallback(() => {
    editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
  }, [editor])

  return (
    <div className="border-b border-neutral-200">
      <div className="flex flex-wrap items-center gap-0.5 border-b border-neutral-100 px-3 py-2">
        <ToolbarButton
          title="제목 1"
          active={editor.isActive('heading', { level: 1 })}
          onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
        >
          <Heading1 size={16} />
        </ToolbarButton>
        <ToolbarButton
          title="제목 2"
          active={editor.isActive('heading', { level: 2 })}
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
        >
          <Heading2 size={16} />
        </ToolbarButton>
        <ToolbarButton
          title="제목 3"
          active={editor.isActive('heading', { level: 3 })}
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
        >
          <Heading3 size={16} />
        </ToolbarButton>

        <Divider />

        <ToolbarButton title="굵게" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
          <Bold size={15} />
        </ToolbarButton>
        <ToolbarButton title="기울임" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <Italic size={15} />
        </ToolbarButton>
        <ToolbarButton
          title="밑줄"
          active={editor.isActive('underline')}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
        >
          <UnderlineIcon size={15} />
        </ToolbarButton>
        <ToolbarButton
          title="취소선"
          active={editor.isActive('strike')}
          onClick={() => editor.chain().focus().toggleStrike().run()}
        >
          <Strikethrough size={15} />
        </ToolbarButton>
        <ToolbarButton
          title="하이라이트"
          active={editor.isActive('highlight')}
          onClick={() => editor.chain().focus().toggleHighlight().run()}
        >
          <Highlighter size={15} />
        </ToolbarButton>
        <ToolbarButton title="코드" active={editor.isActive('code')} onClick={() => editor.chain().focus().toggleCode().run()}>
          <Code size={15} />
        </ToolbarButton>

        <div className="relative">
          <button
            type="button"
            title="글자 색상"
            onClick={() => setShowColorPicker(!showColorPicker)}
            className="flex flex-col items-center gap-0.5 rounded p-1.5 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
          >
            <Baseline size={15} />
            <span
              className="h-1 w-3.5 rounded-sm"
              style={{ background: editor.getAttributes('textStyle').color || '#1f2937' }}
            />
          </button>
          {showColorPicker && (
            <div className="absolute top-full left-0 z-20 mt-1 w-[176px] rounded-xl border border-neutral-200 bg-white p-3 shadow-xl">
              <p className="mb-2 text-xs text-neutral-500">글자 색상</p>
              <div className="grid grid-cols-6 gap-1.5">
                {TEXT_COLORS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    title={c.label}
                    onClick={() => {
                      if (c.value) editor.chain().focus().setColor(c.value).run()
                      else editor.chain().focus().unsetColor().run()
                      setShowColorPicker(false)
                    }}
                    className={`h-6 w-6 rounded-md border transition-transform hover:scale-110 ${
                      editor.getAttributes('textStyle').color === c.value ? 'border-neutral-900 scale-110' : 'border-neutral-200'
                    }`}
                    style={{
                      background:
                        c.value || 'linear-gradient(135deg, #fff 0%, #fff 45%, #ef4444 45%, #ef4444 55%, #fff 55%)',
                    }}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        <Divider />

        <ToolbarButton
          title="왼쪽 정렬"
          active={editor.isActive({ textAlign: 'left' })}
          onClick={() => editor.chain().focus().setTextAlign('left').run()}
        >
          <AlignLeft size={15} />
        </ToolbarButton>
        <ToolbarButton
          title="가운데 정렬"
          active={editor.isActive({ textAlign: 'center' })}
          onClick={() => editor.chain().focus().setTextAlign('center').run()}
        >
          <AlignCenter size={15} />
        </ToolbarButton>
        <ToolbarButton
          title="오른쪽 정렬"
          active={editor.isActive({ textAlign: 'right' })}
          onClick={() => editor.chain().focus().setTextAlign('right').run()}
        >
          <AlignRight size={15} />
        </ToolbarButton>
        <ToolbarButton
          title="양쪽 정렬"
          active={editor.isActive({ textAlign: 'justify' })}
          onClick={() => editor.chain().focus().setTextAlign('justify').run()}
        >
          <AlignJustify size={15} />
        </ToolbarButton>

        <Divider />

        <ToolbarButton
          title="글머리 기호"
          active={editor.isActive('bulletList')}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
        >
          <List size={15} />
        </ToolbarButton>
        <ToolbarButton
          title="번호 목록"
          active={editor.isActive('orderedList')}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered size={15} />
        </ToolbarButton>
        <ToolbarButton
          title="인용"
          active={editor.isActive('blockquote')}
          onClick={() => editor.chain().focus().toggleBlockquote().run()}
        >
          <Quote size={15} />
        </ToolbarButton>
        <ToolbarButton title="구분선" onClick={() => editor.chain().focus().setHorizontalRule().run()}>
          <Minus size={15} />
        </ToolbarButton>
      </div>

      <div className="flex flex-wrap items-center gap-0.5 px-3 py-2">
        <div className="relative">
          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageFile} />
          <ToolbarButton
            title="이미지 첨부"
            disabled={uploading}
            onClick={() => {
              setShowLinkInput(false)
              setShowYoutubeInput(false)
              fileInputRef.current?.click()
            }}
          >
            {uploading ? <span className="animate-pulse text-[10px] text-blue-600">...</span> : <ImageIcon size={15} />}
          </ToolbarButton>
        </div>

        {/* 자료실에서 고르기(묶음 B 2026-12-07): 서버가 내 자료실 그림을 blog-post-images/<내 계정>/ai-auto-blog/에 JPEG로 복사해(직접 첨부와 같은 자리·같은 30일 정리) 본문에 넣는다 */}
        <LibraryPicker target="blog" label="📚 자료실" disabled={uploading} onPicked={(url) => editor.chain().focus().setImage({ src: url }).run()} />

        {/* 본문에서 고른 그림을 자료실에 보관(묶음 D 2단계 2026-12-07): 우리 블로그 보관함 그림일 때만 단추가 보이고(바깥 주소는 숨김), 판정은 서버가 다시 한다.
            부품을 늘 붙여 두어(주소만 바뀜) 다른 그림을 골랐다 돌아와도 「보관됨」이 남는다 */}
        {/* Design 12-07: 보관 단추 칸(KeepInLibrary .wrap)은 container-type이라 내용으로 폭이 정해지지 않아, 도구줄(flex)에서는 폭을 정해 준다. 단추·「보관됨 보기」가 13px 한 줄로 드는 폭 */}
        <div className={selectedImageSrc ? 'w-[150px] shrink-0' : 'hidden'}>
          <KeepInLibrary url={selectedImageSrc} />
        </div>

        <div className="relative">
          <ToolbarButton
            title="AI 이미지 생성"
            active={showAiImageInput}
            disabled={isGeneratingImage}
            onClick={() => {
              setShowAiImageInput(!showAiImageInput)
              setShowLinkInput(false)
              setShowYoutubeInput(false)
            }}
          >
            {isGeneratingImage ? (
              <span className="animate-pulse text-[10px] text-blue-600">...</span>
            ) : (
              <Sparkles size={15} />
            )}
          </ToolbarButton>
          {showAiImageInput && (
            <div className="absolute top-full left-0 z-10 mt-1 min-w-[320px] rounded-lg border border-neutral-200 bg-white p-3 shadow-xl">
              <p className="mb-2 text-xs text-neutral-500">어떤 이미지를 만들까요? (한글로 설명해주세요)</p>
              <textarea
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="예: 카페에서 노트북으로 블로그 글을 쓰는 사람"
                rows={2}
                className="mb-2 w-full resize-none rounded-lg border border-neutral-300 px-2 py-1.5 text-xs text-neutral-900 outline-none focus:border-neutral-900"
                autoFocus
              />
              {aiError && <p className="mb-2 text-[11px] text-red-600">{aiError}</p>}
              <button
                type="button"
                onClick={handleGenerateImage}
                disabled={isGeneratingImage || !aiPrompt.trim()}
                className="rounded bg-blue-100 px-3 py-1.5 text-xs text-blue-700 transition-colors hover:bg-blue-200 disabled:opacity-50"
              >
                {isGeneratingImage ? '생성 중... (몇 초 걸려요)' : '✨ 생성해서 삽입'}
              </button>
            </div>
          )}
        </div>

        <div className="relative">
          <ToolbarButton
            title="동영상 삽입 (YouTube)"
            active={showYoutubeInput}
            onClick={() => {
              setShowYoutubeInput(!showYoutubeInput)
              setShowLinkInput(false)
            }}
          >
            <YoutubeIcon size={15} />
          </ToolbarButton>
          {showYoutubeInput && (
            <div className="absolute top-full left-0 z-10 mt-1 min-w-[320px] rounded-lg border border-neutral-200 bg-white p-3 shadow-xl">
              <p className="mb-2 text-xs text-neutral-500">YouTube URL</p>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                  placeholder="https://www.youtube.com/watch?v=..."
                  className="flex-1 rounded-lg border border-neutral-300 px-2 py-1.5 text-xs text-neutral-900 outline-none focus:border-neutral-900"
                  onKeyDown={(e) => e.key === 'Enter' && addYoutube()}
                  autoFocus
                />
                <button
                  type="button"
                  onClick={addYoutube}
                  className="rounded bg-blue-100 px-3 py-1.5 text-xs text-blue-700 transition-colors hover:bg-blue-200"
                >
                  삽입
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="relative">
          <ToolbarButton
            title="링크 삽입"
            active={editor.isActive('link') || showLinkInput}
            onClick={() => {
              if (editor.isActive('link')) {
                editor.chain().focus().unsetLink().run()
              } else {
                setShowLinkInput(!showLinkInput)
                setShowYoutubeInput(false)
              }
            }}
          >
            <LinkIcon size={15} />
          </ToolbarButton>
          {showLinkInput && (
            <div className="absolute top-full left-0 z-10 mt-1 min-w-[280px] rounded-lg border border-neutral-200 bg-white p-3 shadow-xl">
              <p className="mb-2 text-xs text-neutral-500">링크 URL</p>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://..."
                  className="flex-1 rounded-lg border border-neutral-300 px-2 py-1.5 text-xs text-neutral-900 outline-none focus:border-neutral-900"
                  onKeyDown={(e) => e.key === 'Enter' && setLink()}
                  autoFocus
                />
                <button
                  type="button"
                  onClick={setLink}
                  className="rounded bg-blue-100 px-3 py-1.5 text-xs text-blue-700 transition-colors hover:bg-blue-200"
                >
                  삽입
                </button>
              </div>
            </div>
          )}
        </div>

        <ToolbarButton title="표 삽입 (3×3)" onClick={addTable}>
          <TableIcon size={15} />
        </ToolbarButton>

        <Divider />

        <ToolbarButton title="실행 취소" disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}>
          <Undo size={15} />
        </ToolbarButton>
        <ToolbarButton title="다시 실행" disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}>
          <Redo size={15} />
        </ToolbarButton>

        {uploadError && <span className="ml-2 text-[11px] text-red-600">{uploadError}</span>}
      </div>
    </div>
  )
}

export default function RichTextEditor({
  value,
  onChange,
  placeholder = '내용을 입력하세요...',
  className = '',
}: RichTextEditorProps) {
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ codeBlock: { HTMLAttributes: { class: 'rounded-lg bg-neutral-100 p-4 font-mono text-sm' } } }),
      Underline,
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Link.configure({ openOnClick: false, autolink: true }),
      Image.configure({ inline: false, HTMLAttributes: { class: 'max-w-full rounded-lg' } }),
      Youtube.configure({ width: 640, height: 360, HTMLAttributes: { class: 'w-full overflow-hidden rounded-xl' } }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
    ],
    content: value,
    onUpdate: ({ editor }) => {
      onChange(editor.getHTML())
    },
    editorProps: {
      attributes: {
        class: 'prose max-w-none min-h-[400px] px-4 py-3 focus:outline-none text-sm text-neutral-800 leading-relaxed',
      },
    },
  })

  if (!editor) return null

  return (
    <div className={`overflow-hidden rounded-xl border border-neutral-300 bg-white ${className}`}>
      <Toolbar editor={editor} />
      <EditorContent editor={editor} placeholder={placeholder} />
    </div>
  )
}
