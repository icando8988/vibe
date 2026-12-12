import Link from "next/link";
import { KEY_SETTINGS_HREF } from "@/server/kit-instagram/lib/operatorKeys";
import type { ApiKeyProvider } from "@/server/kit-instagram/types/database.types";
import { MemberKeyForm } from "./MemberKeyForm";

// 12-12: AI·사진 키는 memberKey가 오면 입력 칸(MemberKeyForm, 내 계정 저장)을 보인다. 그 밖의 키는 아래 설명 그대로.
// 인스타 키트 v1.11 이식: 키 입력·수정·삭제 칸을 뺐다. 키는 사이트 연결 관리 화면(키 저장소, 암호화 저장)에서만 등록·삭제한다.
// 이 줄은 등록 여부와 연결 관리 링크, 키트 원본의 발급·가입 바로가기만 보인다(값·앞뒤 글자는 내려보내지 않음).
interface ApiKeyRowProps {
  provider: ApiKeyProvider;
  label: string;
  /** 등록돼 있으면 "등록됨"(lib/apiKeys maskApiKey), 없으면 null */
  maskedValue: string | null;
  helpUrl?: string;
  helpLabel?: string;
  signupUrl?: string;
  signupLabel?: string;
  /** 메인 사이트 매뉴얼 글(platform_guides.id) — 있으면 이 항목 옆에 「📖 발급 방법」 링크(2026-11-13 전체 점검) */
  guideId?: string;
  /** 같은 묶음 위 상자에 바로가기 줄이 이미 있을 때 숨김(12-06 주인님 "위에 하나만 남겨") */
  hideLinks?: boolean;
  /** 12-12: 내 계정에 저장하는 키(AI·사진)면 입력 칸을 보인다. mine = 내 키 있음 */
  memberKey?: { mine: boolean };
}

const GUIDE_BASE_URL = "https://www.buylife.xyz/guides/";

const PLATFORM_LINKS: Record<string, { keyUrl: string; keyLabel: string; signupUrl: string; signupLabel: string }> = {
  openai: {
    keyUrl: "https://platform.openai.com/api-keys",
    keyLabel: "키 발급 바로가기",
    signupUrl: "https://platform.openai.com/signup",
    signupLabel: "플랫폼 가입",
  },
  anthropic: {
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyLabel: "키 발급 바로가기",
    signupUrl: "https://console.anthropic.com/",
    signupLabel: "플랫폼 가입",
  },
  gemini: {
    keyUrl: "https://aistudio.google.com/app/apikey",
    keyLabel: "키 발급 바로가기",
    signupUrl: "https://ai.google.dev/",
    signupLabel: "플랫폼 가입",
  },
  perplexity: {
    keyUrl: "https://www.perplexity.ai/settings/api",
    keyLabel: "키 발급 바로가기",
    signupUrl: "https://www.perplexity.ai/",
    signupLabel: "플랫폼 가입",
  },
  apify: {
    keyUrl: "https://console.apify.com/account/integrations",
    keyLabel: "토큰 발급 바로가기",
    signupUrl: "https://apify.com/",
    signupLabel: "플랫폼 가입",
  },
  pixabay: {
    keyUrl: "https://pixabay.com/api/docs/",
    keyLabel: "무료 키 발급 바로가기",
    signupUrl: "https://pixabay.com/",
    signupLabel: "플랫폼 가입",
  },
  pexels: {
    keyUrl: "https://www.pexels.com/api/",
    keyLabel: "무료 키 발급 바로가기",
    signupUrl: "https://www.pexels.com/",
    signupLabel: "플랫폼 가입",
  },
  facebook_app_id: {
    keyUrl: "https://developers.facebook.com/apps/",
    keyLabel: "Facebook 앱 콘솔",
    signupUrl: "https://developers.facebook.com/",
    signupLabel: "개발자 가입",
  },
  facebook_app_secret: {
    keyUrl: "https://developers.facebook.com/apps/",
    keyLabel: "Facebook 앱 시크릿",
    signupUrl: "https://developers.facebook.com/",
    signupLabel: "개발자 가입",
  },
};

export function ApiKeyRow({
  provider,
  label,
  maskedValue,
  helpUrl,
  helpLabel,
  signupUrl,
  signupLabel,
  guideId,
  hideLinks = false,
  memberKey,
}: ApiKeyRowProps) {
  const platform = PLATFORM_LINKS[provider];
  const finalKeyUrl = helpUrl || platform?.keyUrl;
  const finalKeyLabel = helpLabel || platform?.keyLabel || "키 발급 바로가기";
  const finalSignupUrl = signupUrl || platform?.signupUrl;
  const finalSignupLabel = signupLabel || platform?.signupLabel || "플랫폼 가입";

  return (
    <div className="rounded-xl border border-[#262c3d] bg-[#0d0f17] p-4 transition-all hover:border-[#333b52]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-100 flex items-center gap-2">
            <span>{label}</span>
          </p>
        </div>

        {/* 2단 퀵액션 버튼 세트 (키 발급 바로가기 + 플랫폼 가입) */}
        {!hideLinks && (
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {finalKeyUrl && (
            <a
              href={finalKeyUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-create-key"
              title={`${label} 공식 콘솔 키 생성 바로가기`}
            >
              <span>🔑 {finalKeyLabel}</span>
            </a>
          )}
          {finalSignupUrl && (
            <a
              href={finalSignupUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-platform-signup"
              title={`${label} 플랫폼 공식 가입 바로가기`}
            >
              <span>{finalSignupLabel}</span>
            </a>
          )}
          {guideId && (
            <a
              href={`${GUIDE_BASE_URL}${guideId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold text-pink-300 hover:bg-pink-500/10 hover:text-pink-200 transition-colors max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px] max-sm:px-3"
              title={`${label} 발급·연동 방법 매뉴얼 (새 창)`}
            >
              📖 발급 방법
            </a>
          )}
        </div>
        )}
      </div>

      {memberKey ? (
        <MemberKeyForm provider={provider} label={label} mine={memberKey.mine} shared={!memberKey.mine && !!maskedValue} />
      ) : (
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {maskedValue ? (
          <p className="font-mono text-xs text-emerald-400 font-semibold bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 rounded-lg inline-block">
            ● 등록됨 · 안전하게 보관 중
          </p>
        ) : (
          <p className="text-xs text-slate-400">아직 등록되지 않았습니다.</p>
        )}
        <Link
          href={KEY_SETTINGS_HREF}
          className="px-3 py-1.5 max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px] text-xs font-semibold text-sky-400 hover:text-sky-300 hover:bg-sky-500/10 rounded-md transition-colors"
        >
          {maskedValue ? "연결 관리에서 바꾸기·지우기" : "연결 관리에서 등록하기"}
        </Link>
      </div>
      )}
    </div>
  );
}
