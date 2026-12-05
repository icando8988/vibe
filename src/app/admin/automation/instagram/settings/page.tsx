import { requireUser } from "@/server/kit-instagram/lib/auth";
import { createClient } from "@/server/kit-instagram/lib/supabase/server";
import { registeredKitKeys } from "@/server/kit-instagram/lib/operatorKeys";
import { getInstaAccountForUser } from "@/server/kit-instagram/lib/instagram/memberAccount";
import { PROVIDER_LABELS, maskApiKey } from "@/server/kit-instagram/lib/apiKeys";
import { ApiKeyRow } from "@/components/kit-instagram/settings/ApiKeyRow";
import { GuideLinkButton } from "@/components/kit-instagram/settings/GuideLinkButton";
import { CopyAddress } from "@/components/kit-instagram/settings/CopyAddress";
import { Button } from "@/components/kit-instagram/ui/Button";
import { connectInstagramAccountAction, disconnectInstagramAccountAction } from "@/server/kit-instagram/lib/actions/accounts";
import type { ApiKeyProvider } from "@/server/kit-instagram/types/database.types";
import { FACEBOOK_REDIRECT_NEW, FACEBOOK_REDIRECT_OLD, INSTAGRAM_REDIRECT_NEW, INSTAGRAM_REDIRECT_OLD, META_APP_DOMAIN, UNIFIED_REDIRECT_NEW, hostOfUrl } from "@/server/kit-instagram/lib/oauthRedirect";
import { IS_STANDALONE } from "@/server/kit-instagram/lib/deployment";
import { FACEBOOK_INSTAGRAM_SCOPES, INSTAGRAM_LOGIN_SCOPES, UNIFIED_LOGIN_PUBLISH_SCOPES } from "@/server/kit-instagram/lib/instagram/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/server/kit-instagram/lib/supabase/admin";
import { memberSchedulerState } from "@/server/kit-instagram/lib/posts/memberScheduler";
import { SchedulerModePicker } from "@/components/kit-instagram/settings/SchedulerModePicker";
import { PhotoKeyCheckButton } from "@/components/kit-instagram/settings/PhotoKeyCheckButton";
import { META_APP_PAIR_KEYS, metaAppPairSource } from "@/server/kit-instagram/lib/metaAppPair";

const AUTH_METHOD_LABELS: Record<string, string> = {
  facebook_login: "Facebook 계정 연동",
  instagram_login: "API 키 등록 및 연동",
  unified_login: "통합 로그인",
};

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

// platform_guides.id — 이 페이지가 실제로 등록받는 API 키(OpenAI/Claude/Gemini/Perplexity)에
// 해당하는 매뉴얼만 골랐다(2026-09-13, 플랫폼 표준 "API키등록·플랫폼연동 페이지" 규칙). Meta
// App(Instagram) 연동은 아직 "피드 포스팅" 전용 가이드가 없어(기존 SNS 카테고리 가이드는
// "댓글·DM 자동화" 대상이라 딱 맞지 않음) 대상에서 뺐다 — 필요 시 별도로 추가할 것.
const GUIDE_LINKS: { guideId: string; label: string }[] = [
  { guideId: "6cdae259-b9d2-45ae-9c21-e5f498f78956", label: "인스타그램 계정 연동하기 (자동포스팅)" },
  { guideId: "1c5c24e2-15d4-49b8-b907-0ac6843dee3a", label: "OpenAI API 키 발급받기" },
  { guideId: "d03f65c2-efbb-421f-a041-a075562e3b7a", label: "Anthropic Claude API 키 발급받기" },
  { guideId: "f442cd37-f1e0-42a7-a3de-f9a9acf47cc4", label: "Google Gemini API 키 발급받기" },
  { guideId: "1df95d8b-6a27-4de0-b1d9-8bbc218534ad", label: "Perplexity API 키 발급받기" },
  { guideId: "c315c6d7-4187-446a-86da-5c37d4274d54", label: "Pixabay 무료 사진 키 발급받기" },
];

// 키 칸마다 옆에 붙는 「📖 발급 방법」 링크(2026-11-13 전체 점검). Apify·cron-job.org는 메인 사이트 매뉴얼 글이 아직 없어 뺐다.
const INSTAGRAM_GUIDE_ID = "6cdae259-b9d2-45ae-9c21-e5f498f78956";
const GUIDE_BY_PROVIDER: Partial<Record<ApiKeyProvider, string>> = {
  openai: "1c5c24e2-15d4-49b8-b907-0ac6843dee3a",
  anthropic: "d03f65c2-efbb-421f-a041-a075562e3b7a",
  gemini: "f442cd37-f1e0-42a7-a3de-f9a9acf47cc4",
  perplexity: "1df95d8b-6a27-4de0-b1d9-8bbc218534ad",
  pixabay: "c315c6d7-4187-446a-86da-5c37d4274d54",
  meta_app_id: INSTAGRAM_GUIDE_ID,
  meta_app_secret: INSTAGRAM_GUIDE_ID,
  facebook_app_id: INSTAGRAM_GUIDE_ID,
  unified_config_id: INSTAGRAM_GUIDE_ID,
  facebook_app_secret: INSTAGRAM_GUIDE_ID,
};
/** 배포판(독립 모드)은 AIMaster 매뉴얼 버튼을 숨기므로 칸 옆 링크도 숨긴다 */
const guideFor = (provider: ApiKeyProvider) => (IS_STANDALONE ? undefined : GUIDE_BY_PROVIDER[provider]);

const META_PROVIDERS: ApiKeyProvider[] = ["meta_app_id", "meta_app_secret"];
// 무료 사진 키 발급 주소(v1.63)
const PHOTO_KEY_HELP: Partial<Record<ApiKeyProvider, { url: string; label: string }>> = {
  pixabay: { url: "https://pixabay.com/api/docs/", label: "Pixabay에서 무료 키 받기" },
};
// Facebook 페이지 방식 전용(2026-10-16, Instagram 로그인 방식과 앱 ID가 달라 칸 분리)
const FACEBOOK_PROVIDERS: ApiKeyProvider[] = ["facebook_app_id", "facebook_app_secret"];
// 통합 로그인 방식(주인님 12-05 결정, Meta 'API setup with Unified login'): 앱 ID·시크릿은 Facebook 방식과 같은 칸, 구성 ID만 더 받는다.
// Meta 앱 키 칸 네 개(Backend 쌍 판정의 이름 그대로) — 하나라도 있는데 쌍이 없으면 '함께 저장' 안내
const META_APP_KEY_NAMES = Object.values(META_APP_PAIR_KEYS).flatMap((k) => [k.id, k.secret]);
const UNIFIED_PROVIDERS: ApiKeyProvider[] = ["unified_config_id"];

// 성격별로 묶어서 어떤 키가 어떤 기능에 쓰이는지 한눈에 구분되도록 그룹핑한다.
const SECTIONS: { title: string; description: string; providers: ApiKeyProvider[] }[] = [
  {
    title: "✍️ 캡션/문구 생성 AI",
    description: "게시글 캡션·해시태그 생성에 쓰입니다. 둘 중 1개만 등록해도 됩니다.",
    providers: ["openai", "anthropic"],
  },
  {
    title: "🎨 이미지 생성 AI",
    description: "카드뉴스·피드 이미지 생성 전용입니다.",
    providers: ["gemini"],
  },
  {
    title: "🔍 주제 수집 AI",
    description: "실시간 트렌드 기반 게시글 주제 수집 전용입니다.",
    providers: ["perplexity"],
  },
  {
    title: "🔥 인기 게시물 수집 (선택)",
    description: "카드뉴스 「떡상 리메이크」에서 해시태그·다른 계정의 인기 게시물을 가져올 때 씁니다(apify.com 가입 → Settings → API & Integrations의 Personal API token, 매달 무료 크레딧 $5). 파란 버튼(Facebook 페이지 방식)으로 연결했다면 계정 이름 수집은 토큰 없이 인스타 공식 API로 됩니다. 공식 API가 아닌 수집이라 공개 게시물만, 본인 책임으로 사용해 주세요.",
    providers: ["apify"],
  },
  {
    title: "📷 카드뉴스 배경 무료 사진 (선택)",
    description: "카드뉴스 4단계 「배경 생성」에서 AI 대신 무료 사진을 고를 때 씁니다 — Pixabay(pixabay.com/api/docs 로그인 후 Parameters의 key). 무료이며, 다른 프로그램(감성 글귀 등)에서 이미 넣었다면 그대로 「등록됨」입니다.",
    // 주인님 결정(12-05 "사용 안해 삭제해줘", 모든 화면): Pexels 칸은 그리지 않는다. 키 종류·저장값은 그대로 두고 무시한다.
    providers: ["pixabay"],
  },
];

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string; reason?: string }>;
}) {
  const user = await requireUser();
  const supabase = await createClient();
  const { connected, error, reason } = await searchParams;

  const [{ data: keys }, { data: account }] = await Promise.all([
    registeredKitKeys().then((set) => ({ data: [...set].map((provider) => ({ provider, api_key: "등록됨" })) })),
    getInstaAccountForUser(supabase, user.id).then((data) => ({ data })),
  ]);

  const keyMap = new Map((keys ?? []).map((k) => [k.provider, k.api_key]));
  // 예약 발행 실행 방식(v1.25): 운영 기본 Vercel, 설치 키트 기본 cron-job.org. 지침: 루트 docs/SCHEDULER_POLICY.md
  const scheduler = await memberSchedulerState(createAdminClient() as unknown as SupabaseClient, user.id);
  // Facebook 방식은 전용 칸 또는(이전 방식) 기존 칸, Instagram 방식은 기존 칸이 있으면 연결 버튼을 보여준다
  // 연결 단추 조건 = 서버 연결 시작·콜백과 같은 '같은 칸 쌍' 판정(Backend metaAppPairSource)
  const hasMetaKeys = metaAppPairSource((p) => keyMap.has(p)) !== null;
  // 쌍이 깨짐: 앱 ID나 시크릿 코드 중 하나만 저장된 상태 → 함께 저장하라는 안내
  const metaPairBroken = !hasMetaKeys && META_APP_KEY_NAMES.some((p) => keyMap.has(p));
  // 통합 로그인 단추: 앱 ID·시크릿(위와 같은 조건) + 구성 ID 등록(Backend 연결 시작 조건과 같음)
  const hasUnifiedKeys = hasMetaKeys && keyMap.has("unified_config_id");
  // 예전부터 연결 중인 회원의 옛 주소(환경변수 콜백의 호스트) — 앱 도메인(새 주소)과 같으면 표시하지 않음
  // 사이트 주소 설정이 비었거나 틀려도 화면은 그린다(호스트를 못 뽑으면 빈 값 → 표시 안 함)
  const fbOldHost = hostOfUrl(FACEBOOK_REDIRECT_OLD());
  const oldHost = !fbOldHost || fbOldHost === META_APP_DOMAIN ? null : fbOldHost;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="rounded-2xl border border-pink-500/30 bg-gradient-to-r from-[#131822] via-[#1a1424] to-[#131822] p-6 shadow-[0_4px_25px_rgba(225,48,108,0.15)] relative overflow-hidden">
        <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-amber-500 via-rose-500 to-purple-600" />
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-tr from-[#833AB4] via-[#FD1D1D] to-[#FCB045] text-lg shadow-[0_4px_12px_rgba(225,48,108,0.4)] ring-2 ring-pink-500/30">
            🔑
          </span>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">API키등록·플랫폼연동</h1>
            <p className="mt-1 text-xs text-slate-300">
              캡션/이미지 AI 생성용 본인 키와 인스타그램 자동 포스팅용 Meta 비즈니스 계정을 안전하게 연동합니다.
            </p>
          </div>
        </div>
      </div>

      {connected && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs font-medium text-emerald-300">
          <span>✅</span>
          <span>인스타그램 계정이 성공적으로 연결되었습니다.</span>
        </div>
      )}
      {error && (
        <div className="space-y-1 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          <p className="font-bold">❌ 인스타그램 계정 연결에 실패했습니다.</p>
          {reason && <p className="font-mono text-[11px] text-rose-400">사유: {reason}</p>}
        </div>
      )}

      <div className="space-y-5">
        {/* 내 Meta 앱에 등록할 주소 한눈에 보기 카드 */}
        <div className="rounded-2xl border border-blue-500/30 bg-blue-500/10 p-5 shadow-xs">
          <h2 className="text-sm font-bold text-blue-300 flex items-center gap-1.5">
            <span>🧭</span> 내 Meta 앱에 등록할 주소 한눈에 보기
          </h2>
          <p className="mt-1 mb-3 text-xs text-slate-300 leading-relaxed">
            Meta 개발자 센터(developers.facebook.com › 내 앱)에서 아래 위치에 그대로 붙여넣고, 각 화면 맨 아래 [변경 내용 저장]을 꼭 눌러주세요.
            <br />
            기존 주소는 지우지 말고 새 주소를 &quot;추가&quot;합니다.
          </p>
          <ol className="space-y-3.5 text-xs text-slate-200">
            <li className="space-y-1.5 bg-[#0d0f17]/70 p-3 rounded-xl border border-[#262c3d]">
              <p className="font-semibold text-slate-200">① 앱 설정 › 기본 설정 › 앱 도메인</p>
              {META_APP_DOMAIN ? (
                <CopyAddress value={META_APP_DOMAIN} />
              ) : (
                <p className="text-[11px] text-amber-300">
                  사이트 주소 설정(NEXT_PUBLIC_SITE_URL)이 비어 있거나 https://로 시작하지 않아 앱 도메인을 보여 줄 수 없습니다. 설정을 https://로 시작하는 사이트 주소로 고친 뒤 다시 배포해 주세요.
                </p>
              )}
              {oldHost && <CopyAddress value={oldHost} />}
            </li>
            <li className="space-y-1.5 bg-[#0d0f17]/70 p-3 rounded-xl border border-[#262c3d]">
              <p className="font-semibold text-blue-300">
                ② Facebook 페이지 방식: 비즈니스용 Facebook 로그인 › 설정 › 유효한 OAuth 리디렉션 URI
              </p>
              <CopyAddress value={FACEBOOK_REDIRECT_NEW} />
              {FACEBOOK_REDIRECT_OLD() !== FACEBOOK_REDIRECT_NEW && <CopyAddress value={FACEBOOK_REDIRECT_OLD()} />}
              <p className="text-[11px] text-slate-400">저장 후 같은 화면 맨 위 &quot;URI 리디렉션 유효성 검사기&quot;에 새 주소를 넣고 [URI 확인] → &quot;유효한 리디렉션 URI&quot;가 나오면 됩니다.</p>
            </li>
            <li className="space-y-1.5 bg-[#0d0f17]/70 p-3 rounded-xl border border-[#262c3d]">
              <p className="font-semibold text-emerald-300">
                ③ Instagram 로그인 방식: 이용 사례 › 맞춤 설정 › Instagram 로그인이 포함된 API 설정 › Instagram 비즈니스 로그인 설정 › OAuth 리디렉션 URI
              </p>
              <CopyAddress value={INSTAGRAM_REDIRECT_NEW} />
              {INSTAGRAM_REDIRECT_OLD() !== INSTAGRAM_REDIRECT_NEW && <CopyAddress value={INSTAGRAM_REDIRECT_OLD()} />}
            </li>
            <li className="space-y-1 bg-[#0d0f17]/70 p-3 rounded-xl border border-[#262c3d]">
              <p className="font-semibold text-slate-200">④ 이 화면에 넣을 앱 ID</p>
              <p className="text-slate-400">· Facebook 페이지 방식: 앱 설정 › 기본 설정 맨 위 <b>앱 ID·앱 시크릿 코드</b> → 아래 &quot;📘 Facebook 페이지 방식용&quot; 칸</p>
              <p className="text-slate-400">· Instagram 로그인 방식: ③ 화면 맨 위 <b>Instagram 앱 ID·시크릿 코드</b> → 아래 &quot;Instagram 앱 ID&quot; 칸</p>
              <p className="text-slate-400">· 통합 로그인 방식: Facebook 페이지 방식과 같은 <b>앱 ID·앱 시크릿 코드</b> + ⑦의 <b>구성 ID</b></p>
            </li>
            <li className="bg-[#0d0f17]/70 p-3 rounded-xl border border-[#262c3d]">
              <p className="font-semibold text-slate-200">⑤ 앱 역할 › 역할(또는 테스터)에 본인 인스타그램·Facebook 계정 추가</p>
              <p className="text-slate-400 mt-0.5">앱이 개발 모드이면 등록된 계정만 연결할 수 있습니다.</p>
            </li>
            {/* 연결 단추가 Meta에 실제로 요청하는 권한(client.ts 상수 그대로, 2026-12-05) */}
            <li className="space-y-1.5 bg-[#0d0f17]/70 p-3 rounded-xl border border-[#262c3d]" data-meta-scopes>
              <p className="font-semibold text-slate-200">⑥ 연결할 때 요청하는 권한(허용 화면에서 모두 허용)</p>
              <p className="text-blue-300">· Facebook 페이지 방식</p>
              <p className="flex flex-wrap gap-1.5">{FACEBOOK_INSTAGRAM_SCOPES.split(",").map((scope) => <code key={scope} className="rounded bg-[#161922] px-1.5 py-0.5 font-mono text-[11px] text-slate-200">{scope}</code>)}</p>
              <p className="text-emerald-300">· Instagram 로그인 방식</p>
              <p className="flex flex-wrap gap-1.5">{INSTAGRAM_LOGIN_SCOPES.split(",").map((scope) => <code key={scope} className="rounded bg-[#161922] px-1.5 py-0.5 font-mono text-[11px] text-slate-200">{scope}</code>)}</p>
              <p className="text-violet-300">· 통합 로그인 방식</p>
              <p className="text-slate-400">권한을 연결 단추가 보내지 않고 ⑦에서 구성을 만들 때 고릅니다. 게시에 필요한 권한:</p>
              <p className="flex flex-wrap gap-1.5">{UNIFIED_LOGIN_PUBLISH_SCOPES.map((scope) => <code key={scope} className="rounded bg-[#161922] px-1.5 py-0.5 font-mono text-[11px] text-slate-200">{scope}</code>)}</p>
            </li>
            {/* 통합 로그인 방식(주인님 12-05 결정). 리디렉션 URL은 실제 콜백과 같은 상수(UNIFIED_REDIRECT_NEW). */}
            <li className="space-y-1.5 bg-[#0d0f17]/70 p-3 rounded-xl border border-[#262c3d]" data-unified-guide>
              <p className="font-semibold text-violet-300">
                ⑦ 통합 로그인 방식(선택): 이용 사례 › 맞춤 설정 › API setup with Unified login › 새로운 구성 만들기 › 리디렉션 URL
              </p>
              <CopyAddress value={UNIFIED_REDIRECT_NEW} />
              <p className="text-slate-400">구성을 저장한 뒤 그 구성의 로그인 URL에 있는 <b>config_id</b> 값(숫자)을 복사해 연결 관리의 &quot;인스타 통합 로그인 구성 ID&quot; 칸에 넣습니다. 구성 ID는 비밀값이 아닙니다.</p>
              <p className="text-slate-400">Facebook 페이지가 없어도 되지만 인스타 계정이 비즈니스 포트폴리오에 연결돼 있어야 합니다.</p>
            </li>
          </ol>
        </div>

        {SECTIONS.filter((s) => !(IS_STANDALONE && (s.providers.includes("apify") || s.providers.includes("pixabay")))).map((section) => (
          <div
            key={section.title}
            className="rounded-2xl border border-[#262c3d] bg-[#161922] p-5 shadow-xs"
          >
            <div className="mb-3.5">
              <h2 className="text-sm font-bold text-slate-100">{section.title}</h2>
              <p className="text-xs text-slate-400 mt-0.5">{section.description}</p>
            </div>
            <div className="space-y-3">
              {section.providers.map((provider) => (
                <ApiKeyRow
                  key={provider}
                  provider={provider}
                  label={PROVIDER_LABELS[provider]}
                  maskedValue={keyMap.has(provider) ? maskApiKey(keyMap.get(provider)!) : null}
                  helpUrl={PHOTO_KEY_HELP[provider]?.url}
                  helpLabel={PHOTO_KEY_HELP[provider]?.label}
                  guideId={guideFor(provider)}
                />
              ))}
              {section.providers
                .filter((provider): provider is "pixabay" => provider === "pixabay" && keyMap.has(provider))
                .map((provider) => (
                  <PhotoKeyCheckButton key={`check-${provider}`} provider={provider} />
                ))}
            </div>
          </div>
        ))}

        {/* 🔑 API 키 등록 및 연동 그룹 (Instagram Login, BYOK 방식) */}
        <div className="rounded-2xl border border-[#262c3d] bg-[#161922] p-5 shadow-xs">
          <div className="mb-3.5">
            <h2 className="text-sm font-bold text-slate-100">🔑 API 키 등록 및 연동 (Meta Graph API)</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              아래 &quot;연동 계정&quot;의 기본(Facebook) 방식으로 연결이 안 될 때 쓰는 대체 연결 방법입니다. 본인 소유의 Meta 개발자 센터 &quot;Instagram API 맞춤 설정&quot; 화면에 있는 &quot;Instagram 앱 ID&quot; 및 &quot;Instagram 앱 시크릿 코드&quot;를 등록한 뒤, 아래 &quot;API 키 방식으로 연결하기&quot;를 눌러주세요.
            </p>
          </div>

          <div className="mb-3.5 space-y-2 rounded-xl bg-[#0d0f17] border border-[#262c3d] p-3.5 text-xs text-slate-300">
            <p>
              Meta App Dashboard에서 만든 앱의 유효한 OAuth 리디렉션 URI에 아래 주소를 추가로 등록해주셔야 합니다. 또한 그 앱의 &quot;역할&quot; 메뉴에서 본인 인스타그램 계정을 테스터(tester)로 추가해두어야 App Review 없이 바로 연결할 수 있습니다.
            </p>
            {INSTAGRAM_REDIRECT_OLD() !== INSTAGRAM_REDIRECT_NEW && (
              <p className="font-semibold text-slate-200">아래 두 주소를 모두 등록해주세요(기존 주소는 곧 정리될 예정이라 새 주소도 꼭 추가).</p>
            )}
            <CopyAddress value={INSTAGRAM_REDIRECT_OLD()} />
            {INSTAGRAM_REDIRECT_OLD() !== INSTAGRAM_REDIRECT_NEW && <CopyAddress value={INSTAGRAM_REDIRECT_NEW} />}
            <p className="text-slate-400">인스타그램 비즈니스 또는 크리에이터(전문) 계정만 연결할 수 있습니다(개인 계정 불가).</p>
          </div>

          <div className="mb-4 space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs leading-relaxed text-amber-200">
            <p className="font-bold">⚠️ &quot;Instagram 앱 ID&quot;는 앱 화면 맨 위의 &quot;앱 ID&quot;(Facebook 앱 ID)와 다른 값입니다.</p>
            <p>
              Meta 앱 대시보드 › <b>이용 사례</b> › <b>맞춤 설정</b> › (Instagram API) › <b>Instagram 로그인이 포함된 API 설정</b> 화면 맨 위의 <b>Instagram 앱 ID</b>와 <b>Instagram 앱 시크릿 코드</b>(표시 버튼)를 넣어주세요.
            </p>
            <p>새 콜백 주소는 같은 화면의 &quot;Instagram 비즈니스 로그인 설정&quot;에 추가합니다.</p>
            <p className="text-rose-300 font-medium">맨 위 앱 ID를 넣으면 연결할 때 Instagram 화면에 &quot;Invalid platform app&quot; 오류가 납니다.</p>
            <p>
              이 칸은 <b>Instagram 로그인 방식</b> 전용입니다.
              <br />
              <b>Facebook 페이지로 연결하기</b> 방식은 아래 &quot;Facebook 앱 ID·Facebook 앱 시크릿 코드 (Facebook 페이지 방식)&quot; 칸(맨 위 앱 ID·앱 시크릿 코드)을 따로 등록해 쓰세요.
            </p>
          </div>

          <div className="space-y-3">
            {META_PROVIDERS.map((provider) => (
              <ApiKeyRow
                key={provider}
                provider={provider}
                label={PROVIDER_LABELS[provider]}
                maskedValue={keyMap.has(provider) ? maskApiKey(keyMap.get(provider)!) : null}
                helpUrl="https://developers.facebook.com/apps"
                helpLabel="Meta App Dashboard에서 발급받기"
                guideId={guideFor(provider)}
              />
            ))}
          </div>

          <div className="mt-5 space-y-3 border-t border-[#262c3d] pt-4">
            <div>
              <h3 className="text-xs font-bold text-blue-300">📘 Facebook 페이지 방식용 (선택)</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                &quot;Facebook 페이지로 연결하기&quot;를 쓸 때만 등록합니다. Meta 앱 대시보드 › 앱 설정 › 기본 설정의 <b>앱 ID</b>와 <b>앱 시크릿 코드</b>(화면 맨 위 값)를 넣으세요. 비워 두면 예전처럼 위 칸의 값을 사용합니다.
              </p>
            </div>
            {FACEBOOK_PROVIDERS.map((provider) => (
              <ApiKeyRow
                key={provider}
                provider={provider}
                label={PROVIDER_LABELS[provider]}
                maskedValue={keyMap.has(provider) ? maskApiKey(keyMap.get(provider)!) : null}
                helpUrl="https://developers.facebook.com/apps"
                helpLabel="Meta App Dashboard에서 확인하기"
                guideId={guideFor(provider)}
              />
            ))}
          </div>

          <div className="mt-5 space-y-3 border-t border-[#262c3d] pt-4" data-unified-keys>
            <div>
              <h3 className="text-xs font-bold text-violet-300">🔗 통합 로그인용 (선택)</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                &quot;통합 로그인으로 연결하기&quot;를 쓸 때만 등록합니다. 앱 ID·시크릿은 위 Facebook 페이지 방식 칸 값을 함께 쓰고, 여기에는 Meta 통합 로그인 구성의 <b>config_id</b>만 넣습니다(위 ⑦).
              </p>
            </div>
            {UNIFIED_PROVIDERS.map((provider) => (
              <ApiKeyRow
                key={provider}
                provider={provider}
                label={PROVIDER_LABELS[provider]}
                maskedValue={keyMap.has(provider) ? maskApiKey(keyMap.get(provider)!) : null}
                helpUrl="https://developers.facebook.com/apps"
                helpLabel="Meta App Dashboard에서 확인하기"
                guideId={guideFor(provider)}
              />
            ))}
          </div>
        </div>

        {/* 📷 연동 계정 그룹 */}
        <div className="rounded-2xl border border-[#262c3d] bg-[#161922] p-5 shadow-xs">
          <div className="mb-3.5">
            <h2 className="text-sm font-bold text-slate-100">📷 연동 계정</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              인스타그램 비즈니스 또는 크리에이터(전문) 계정만 연결할 수 있습니다(개인 계정 불가).
            </p>
          </div>
          <div className="rounded-xl border border-[#262c3d] bg-[#0d0f17] p-4">
            {account ? (
              <div>
                <p className="text-xs text-slate-400">연결된 계정</p>
                <p className="mt-1 text-lg font-bold text-pink-300 font-mono">
                  @{account.ig_username ?? account.ig_user_id}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  연결 방식: {AUTH_METHOD_LABELS[account.auth_method] ?? account.auth_method}
                </p>
                {account.shared_id && account.connected_via !== "auto-instagram-posting" && (
                  <p className="mt-1 text-xs text-emerald-300">다른 Instagram 프로그램에서 연결한 계정을 함께 쓰고 있어요.</p>
                )}
                <p className="mt-1 text-xs text-slate-500">연결을 해제하면 이 계정을 함께 쓰는 다른 Instagram 프로그램에서도 해제됩니다.</p>
                {account.token_expires_at && (
                  <p className="mt-1 text-xs text-slate-400">
                    토큰 만료: {new Date(account.token_expires_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}
                  </p>
                )}
                <form action={disconnectInstagramAccountAction} className="mt-4">
                  <Button type="submit" variant="danger">
                    연결 해제
                  </Button>
                </form>
                <div className="mt-3">
                  {FACEBOOK_REDIRECT_OLD() !== FACEBOOK_REDIRECT_NEW && (
                    <div className="flex flex-wrap gap-2">
                      <form action={connectInstagramAccountAction}>
                        <input type="hidden" name="method" value="facebook_login" />
                        <input type="hidden" name="callback" value="new" />
                        <Button type="submit" variant="facebook">Facebook 방식 새 주소로 다시 연결</Button>
                      </form>
                      <form action={connectInstagramAccountAction}>
                        <input type="hidden" name="method" value="instagram_login" />
                        <input type="hidden" name="callback" value="new" />
                        <Button type="submit" variant="instagram">Instagram 방식 새 주소로 다시 연결</Button>
                      </form>
                      <p className="w-full text-[11px] text-slate-400 mt-1">Meta 앱에 새 콜백 주소를 등록한 경우에 사용하세요.</p>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div>
                <p className="mb-4 text-xs text-slate-300 leading-relaxed">
                  게시글을 자동으로 게시하려면 먼저 위 &quot;API 키 등록 및 연동&quot;에서 본인 소유의 Meta 앱(App ID/Secret)을 등록한 뒤, 인스타그램 계정을 연결해야 합니다.
                </p>
                {hasMetaKeys ? (
                  <div className="space-y-3">
                    <form action={connectInstagramAccountAction}>
                      <input type="hidden" name="method" value="facebook_login" />
                      <Button type="submit" variant="facebook">Facebook 페이지로 연결하기</Button>
                    </form>
                    <div className="space-y-1.5 text-xs text-slate-400">
                      <p>Facebook 로그인 방식은 내 Meta 앱의 유효한 OAuth 리디렉션 URI에 아래 주소를 추가해야 합니다.</p>
                      <CopyAddress value={FACEBOOK_REDIRECT_OLD()} />
                      {FACEBOOK_REDIRECT_OLD() !== FACEBOOK_REDIRECT_NEW && <CopyAddress value={FACEBOOK_REDIRECT_NEW} />}
                    </div>
                    <form action={connectInstagramAccountAction}>
                      <input type="hidden" name="method" value="instagram_login" />
                      <Button type="submit" variant="instagram">
                        Instagram 로그인 방식으로 연결하기
                      </Button>
                    </form>
                    {hasUnifiedKeys ? (
                      <div className="space-y-1.5" data-unified-connect>
                        <form action={connectInstagramAccountAction}>
                          <input type="hidden" name="method" value="unified_login" />
                          <Button type="submit" variant="facebook">통합 로그인으로 연결하기</Button>
                        </form>
                        <div className="space-y-1.5 text-xs text-slate-400">
                          <p>통합 로그인 방식은 Meta 통합 로그인 구성의 리디렉션 URL에 아래 주소가 있어야 합니다.</p>
                          <CopyAddress value={UNIFIED_REDIRECT_NEW} />
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400" data-unified-connect-hint>통합 로그인 구성 ID를 등록하면 &quot;통합 로그인으로 연결하기&quot; 단추가 나타납니다.</p>
                    )}
                    {FACEBOOK_REDIRECT_OLD() !== FACEBOOK_REDIRECT_NEW && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <form action={connectInstagramAccountAction}>
                          <input type="hidden" name="method" value="facebook_login" />
                          <input type="hidden" name="callback" value="new" />
                          <Button type="submit" variant="facebook">Facebook 방식 새 주소로 연결</Button>
                        </form>
                        <form action={connectInstagramAccountAction}>
                          <input type="hidden" name="method" value="instagram_login" />
                          <input type="hidden" name="callback" value="new" />
                          <Button type="submit" variant="instagram">Instagram 방식 새 주소로 연결</Button>
                        </form>
                        <p className="w-full text-[11px] text-slate-400">Meta 앱에 새 콜백 주소를 등록한 경우에 사용하세요.</p>
                      </div>
                    )}
                  </div>
                ) : metaPairBroken ? (
                  <p className="text-xs text-amber-300" data-meta-pair-hint>
                    앱 ID와 시크릿 코드를 함께 저장해 주세요. Facebook 앱 ID·시크릿 코드, 또는 Instagram 앱 ID·시크릿 코드 중 한 묶음을 둘 다 등록하면 연결 버튼이 나타납니다.
                  </p>
                ) : (
                  <p className="text-xs text-slate-400">Meta 앱 ID/Secret을 등록하면 연결 버튼이 나타납니다.</p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* ⏰ 예약 발행 (v1.25) */}
        <div className="rounded-2xl border border-[#262c3d] bg-[#161922] p-5 shadow-xs">
          <div className="mb-3.5">
            <h2 className="text-sm font-bold text-slate-100">⏰ 예약 발행</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {scheduler.defaultMode === "cronjob"
                ? "예약한 글을 정한 시각에 자동으로 올리는 방식을 고릅니다. 기본은 「내 cron-job.org」(무료 — 연결 관리에 키만 등록)이고, Vercel 유료(Pro)라면 「Vercel 예약 호출」을 켜고 고를 수 있습니다."
                : "예약한 글을 정한 시각에 자동으로 올리는 방식을 고릅니다. 기본은 「사이트 기본(Vercel)」이라 따로 할 일이 없고, 본인 계정으로 돌리고 싶으면 「내 cron-job.org」를 고르세요."}{" "}
              예약은 게시글 작성·수정 화면에서 하고, 즉시 게시는 방식과 상관없이 됩니다.
              {!IS_STANDALONE && " 카드뉴스 스튜디오 예약도 이 설정 하나로 함께 실행됩니다."}
            </p>
          </div>
          <SchedulerModePicker initialMode={scheduler.mode} defaultMode={scheduler.defaultMode} platformAvailable={scheduler.platformAvailable} hasKey={scheduler.hasKey} />
          <p className="mb-2 text-xs font-semibold text-slate-200">cron-job.org API 키 (「내 cron-job.org」를 쓸 때만)</p>
          <ol className="mb-3 list-decimal space-y-1 pl-4 text-xs text-slate-400">
            <li><a className="font-semibold text-pink-400 underline" href="https://console.cron-job.org/signup" target="_blank" rel="noopener noreferrer">cron-job.org</a> 무료 가입 → 이메일 인증 → 로그인</li>
            <li>콘솔 <strong className="text-slate-200">Settings → API</strong> → <strong className="text-slate-200">Create API key</strong> → 키 복사 (<strong className="text-slate-200">IP 제한은 켜지 마세요</strong>)</li>
            <li>아래에 붙여 넣고 저장 → 위에서 「내 cron-job.org」 선택. 이 키는 예약 기능이 있는 다른 프로그램에서도 그대로 씁니다.</li>
          </ol>
          <ApiKeyRow
            provider="cronjob_org_api_key"
            label={PROVIDER_LABELS.cronjob_org_api_key}
            maskedValue={keyMap.has("cronjob_org_api_key") ? maskApiKey(keyMap.get("cronjob_org_api_key")!) : null}
          />
        </div>

        {/* 📖 연동 매뉴얼 */}
        <div className="rounded-2xl border border-[#262c3d] bg-[#161922] p-5 shadow-xs">
          <div className="mb-3.5">
            <h2 className="text-sm font-bold text-slate-100">📖 연동 매뉴얼</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              이 프로그램에서 사용하는 API 키 발급 방법을 팝업창으로 열어 옆에 두고 그대로 따라 할 수 있습니다.
            </p>
          </div>
          {IS_STANDALONE ? (
            <p className="text-xs text-slate-300">설치 키트의 <code>KIT/PLATFORMS.md</code>에 플랫폼별 가입·키 발급 방법이 있습니다.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {GUIDE_LINKS.map((guide) => (
                <GuideLinkButton key={guide.guideId} guideId={guide.guideId} label={guide.label} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
