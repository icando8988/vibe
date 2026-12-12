import { requireProgramAccess } from "@/kits/wp/lib/access";
import { getMemberKeyStates, type MemberKeyProvider } from "@/kits/wp/lib/memberKeys";
import { DRAFT_MODELS } from "@/kits/wp/lib/draft/models";
import { IMAGE_MODELS } from "@/kits/wp/lib/image/models";
import Link from "next/link";
import { PerplexityPreference } from "@/kits/wp/components/settings/PerplexityPreference";
import { KeyInput } from "@/kits/wp/components/settings/KeyInput";
import { IS_STANDALONE, KEYS_URL, KEYS_LABEL, SHARED_NOTE } from "@/kits/wp/lib/deployment";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

const KEYS = [
  { provider: "anthropic", label: "Anthropic(Claude) API 키", use: "원고 만들기 · 이미지 장면 기획", get: "https://console.anthropic.com/settings/keys" },
  { provider: "gemini", label: "Gemini API 키", use: "본문·대표 이미지 만들기", get: "https://aistudio.google.com/apikey" },
  { provider: "perplexity", label: "Perplexity API 키(선택)", use: "글 수집 · 화제 검색(유료)", get: "https://www.perplexity.ai/settings/api", guide: "/admin/automation/wp/guide#collector-keys" },
  { provider: "youtube_api_key", label: "YouTube Data API v3 키(선택)", use: "글 수집 · 유튜브 쇼츠 검색(무료 할당량)", get: "https://console.cloud.google.com/apis/library/youtube.googleapis.com", guide: "/admin/automation/wp/guide#collector-keys" },
  { provider: "google_client_id", label: "구글 앱 Client ID(블로거)", use: "구글 블로그 연결 · 내 구글 OAuth 앱", get: "https://console.cloud.google.com/apis/credentials", guide: "/admin/automation/wp/guide#step3" },
  { provider: "google_client_secret", label: "구글 앱 Client Secret(블로거)", use: "구글 블로그 연결 · 토큰 갱신", get: "https://console.cloud.google.com/apis/credentials", guide: "/admin/automation/wp/guide#step3" },
] as { provider: string; label: string; use: string; get: string; guide?: string }[];

export default async function SettingsPage() {
  const user = await requireProgramAccess();
  const { registered, mine } = await getMemberKeyStates();

  return (
    <div className="space-y-6">
      <div>
        <span className="inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-extrabold text-blue-700">⚙️ 연료 점검</span>
        <h1 className="mt-2 text-3xl font-black">AI 키·모델</h1>
        <p className="mt-1 text-sm text-[color:var(--muted)]">이 프로그램은 회원님 본인 키로만 동작합니다. {IS_STANDALONE ? "아래 칸에 키를 붙여 넣고 저장하면 됩니다(저장한 값은 다시 보이지 않습니다)." : `키는 ${KEYS_LABEL}에서 한 번 넣으면 ${SHARED_NOTE}이 함께 씁니다.`}</p>
      </div>

      <div className="lp-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-black">🔑 키 등록 상태</h2>
          {!IS_STANDALONE && <a href={KEYS_URL} target="_blank" rel="noreferrer" className="lp-btn">키 등록·수정하러 가기 ↗</a>}
        </div>
        <ul className="mt-3 space-y-2">
          {KEYS.map((k) => {
            const isRegistered = registered.has(k.provider as MemberKeyProvider);
            const isMine = mine.has(k.provider as MemberKeyProvider);
            return (
              <li key={k.provider} className="flex flex-wrap items-center gap-3 rounded-xl bg-[color:var(--surface-soft)] px-3 py-2.5 text-sm">
                <span className={`lp-tag ${isRegistered ? "lp-tag-ok" : "lp-tag-warn"}`}>{isMine ? "내 키" : isRegistered ? "공용 키" : "없음"}</span>
                <b>{k.label}</b>
                <span className="text-[color:var(--muted)]">{k.use}</span>
                <span className="ml-auto flex gap-3">
                  {k.guide && <Link href={k.guide} className="text-xs font-bold text-[color:var(--wp)] underline">📖 발급 매뉴얼</Link>}
                  {!isRegistered && <a href={k.get} target="_blank" rel="noreferrer" className="text-xs font-bold text-[color:var(--wp)] underline">발급받는 곳 ↗</a>}
                </span>
                {IS_STANDALONE && <KeyInput provider={k.provider} registered={isRegistered} deletable={isMine} />}
                {k.provider === "perplexity" && <div className="w-full"><PerplexityPreference key={user.id} userId={user.id} /></div>}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="lp-card">
          <h2 className="text-lg font-black">✍️ 원고 AI</h2>
          <p className="mt-1 text-xs text-[color:var(--muted)]">원고 만들기 화면에서 매번 고릅니다. 기본값은 「균형」입니다.</p>
          <ul className="mt-3 space-y-2 text-sm">
            {DRAFT_MODELS.map((m) => <li key={m.id} className="rounded-xl border-2 border-[color:var(--border)] px-3 py-2"><b>{m.label}</b><span className="block text-xs text-[color:var(--muted)]">{m.note}</span></li>)}
          </ul>
        </div>
        <div className="lp-card">
          <h2 className="text-lg font-black">🖼 이미지 AI</h2>
          <p className="mt-1 text-xs text-[color:var(--muted)]">편집 화면의 이미지 칸에서 고릅니다. 장면 기획은 Claude Haiku로 1번(약 1원).</p>
          <ul className="mt-3 space-y-2 text-sm">
            {IMAGE_MODELS.map((m) => <li key={m.id} className="rounded-xl border-2 border-[color:var(--border)] px-3 py-2"><b>{m.label}</b><span className="block text-xs text-[color:var(--muted)]">{m.note}</span></li>)}
          </ul>
        </div>
      </div>
      <p className="text-xs text-[color:var(--muted)]">금액은 2026년 11월 공식 가격 기준 대략값이며, 실제 요금은 각 AI 회사가 회원님 키로 청구합니다.</p>
    </div>
  );
}
