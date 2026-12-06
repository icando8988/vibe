import Link from "next/link";
import { CopyAddress } from "@/components/kit-instagram/settings/CopyAddress";
import { FACEBOOK_REDIRECT_NEW, UNIFIED_REDIRECT_NEW } from "@/server/kit-instagram/lib/oauthRedirect";
import { UNIFIED_LOGIN_PUBLISH_SCOPES } from "@/server/kit-instagram/lib/instagram/client";
import { IS_STANDALONE } from "@/server/kit-instagram/lib/deployment";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export const metadata = {
  title: "연동 & 사용 매뉴얼 | INSTA 포스팅 자동화",
  description: "Meta 계정 연결부터 글감 수집, AI 캡션·이미지, 즉시·예약 게시까지의 사용법",
};

// 2026-12-06 주인님 지시("글자가 잘 안보여 가독성있게 폰트키우고 불필요한 내용은 수정 삭제해 핵심적인 내용만 남겨"):
// 본문 12px→16px·흐린 글자(slate-400)→slate-300, 홍보 문구·알고리즘 팁·캡션 공식·하단 홍보 띠·메뉴 주소 글자·기술 설명 FAQ는 뺐다.
const STEPS = [
  { n: 1, icon: "🔑", title: "AI 키 등록", body: "글과 이미지를 만들 AI 키(Gemini·OpenAI·Claude 등)를 본인 것으로 넣습니다.", href: "/admin/automation/instagram/settings", link: "설정 열기" },
  { n: 2, icon: "📷", title: "인스타 계정 연결", body: "아래 두 경로 중 하나로 인스타 비즈니스 계정을 연결합니다.", href: "/admin/automation/instagram/settings", link: "설정 열기" },
  { n: 3, icon: "📰", title: "글감 모으기", body: "웹 주소·RSS·Perplexity 트렌드 검색으로 글감을 모으고 하나를 고릅니다.", href: "/admin/automation/instagram/candidates", link: "주제 수집 열기" },
  { n: 4, icon: "🎨", title: "캡션·이미지 만들기", body: "새 글에서 피드(1장)나 카드뉴스(4장)를 고르면 AI가 캡션·해시태그·이미지를 만듭니다.", href: "/admin/automation/instagram/posts", link: "게시글 관리 열기" },
  { n: 5, icon: "🚀", title: "바로 또는 예약 게시", body: "작성 화면 아래에서 임시저장·예약 게시·즉시 게시 중 하나를 고릅니다.", href: "/admin/automation/instagram/posts", link: "게시글 관리 열기" },
];

const box = "rounded-xl bg-[#161922] border border-[#262c3d]";

export default function GuidePage() {
  return (
    <div className="mx-auto max-w-5xl space-y-8 pb-12 text-base leading-relaxed text-slate-300">
      {/* 1. 머리 */}
      <div className="rounded-2xl border border-pink-500/30 bg-gradient-to-r from-pink-500/15 via-rose-500/10 to-purple-600/15 p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-2">
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-100">📸 인스타 자동화 사용법</h1>
            <p className="text-base sm:text-lg text-slate-200">글감을 모으고, AI로 캡션과 이미지를 만들어 인스타그램에 바로 또는 예약해서 올립니다.</p>
          </div>
          <Link
            href="/admin/automation/instagram/candidates"
            className="max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px] shrink-0 rounded-xl bg-gradient-to-r from-pink-700 via-rose-700 to-purple-600 px-5 py-3 text-base font-bold text-white shadow-md hover:opacity-90 transition-opacity"
          >
            새 포스팅 시작하기 🚀
          </Link>
        </div>
      </div>

      {/* 2. 5단계 */}
      <section className="space-y-4" aria-labelledby="guide-steps">
        <h2 id="guide-steps" className="text-xl sm:text-2xl font-bold text-pink-300">⚡ 5단계로 올리기</h2>
        <ol className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {STEPS.map((s) => (
            <li key={s.n} className={`flex flex-col justify-between p-5 ${box}`}>
              <div>
                <p className="mb-2 text-sm font-bold text-pink-300">
                  {s.icon} {s.n}단계
                </p>
                <h3 className="mb-2 text-lg font-bold text-slate-100">{s.title}</h3>
                <p>{s.body}</p>
              </div>
              <div className="mt-3 pt-2 border-t border-[#262c3d] text-base font-medium">
                <Link href={s.href} className="text-pink-300 underline-offset-4 hover:underline">
                  👉 {s.link}
                </Link>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* 3. Meta 연결 두 경로 */}
      <section className={`p-5 sm:p-6 space-y-4 ${box}`} aria-labelledby="guide-meta">
        <h2 id="guide-meta" className="text-xl sm:text-2xl font-bold text-indigo-300">🧭 Meta 개발자 센터 계정 연동 2가지 경로 안내</h2>
        <p>
          인스타 <strong className="text-slate-100">비즈니스 또는 크리에이터 계정</strong>만 연결할 수 있습니다. Meta 개발자 센터에서 앱을 만든 뒤, 아래 두 가지 경로 중 1개만 하면 됩니다.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 경로 A: Facebook 페이지 방식 */}
          <div className="p-4 sm:p-5 rounded-xl bg-[#0d0f17] border border-[#262c3d] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-bold text-blue-300">📘 경로 A. Facebook 페이지 방식 (파란 버튼)</h3>
              <span className="px-2.5 py-0.5 text-sm rounded-full bg-blue-500/10 text-blue-300 border border-blue-500/30">권장</span>
            </div>
            <p>인스타 계정이 Facebook 페이지와 연결돼 있을 때 쓰는 기본 방식입니다.</p>
            <ol className="list-decimal space-y-2 pl-5">
              <li>
                Meta 앱 설정 › 기본 설정의 <strong className="text-slate-100">앱 ID / 앱 시크릿 코드</strong>를 설정 화면에 넣습니다.
              </li>
              <li>아래 주소를 Meta의 &quot;유효한 OAuth 리디렉션 URI&quot;에 등록합니다.</li>
            </ol>
            {/* 주소는 복사 부품이 직접 보여 준다(옆에 같은 주소를 한 번 더 쓰지 않음, 12-06) */}
            <div className="font-mono text-sm">
              <CopyAddress value={FACEBOOK_REDIRECT_NEW} />
            </div>
          </div>

          {/* 경로 B: 통합 로그인 방식(주인님 12-05 결정, Meta 'API setup with Unified login') — 리디렉션은 실제 콜백 상수 */}
          <div className="p-4 sm:p-5 rounded-xl bg-[#0d0f17] border border-[#262c3d] space-y-3" data-unified-guide>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-bold text-violet-300">🔗 경로 B. 통합 로그인 방식</h3>
              <span className="px-2.5 py-0.5 text-sm rounded-full bg-violet-500/10 text-violet-300 border border-violet-500/30">선택</span>
            </div>
            <p>Facebook 페이지가 없어도 됩니다. 인스타 계정이 비즈니스 포트폴리오에 연결돼 있어야 합니다.</p>
            <ol className="list-decimal space-y-2 pl-5">
              <li>
                이용 사례 › 맞춤 설정 › <strong className="text-slate-100">API setup with Unified login</strong>에서 새 구성을 만듭니다(권한 {UNIFIED_LOGIN_PUBLISH_SCOPES.join("·")}).
              </li>
              <li>아래 주소를 구성의 리디렉션 URL에 등록합니다.</li>
            </ol>
            {/* 주소는 복사 부품이 직접 보여 준다(옆에 같은 주소를 한 번 더 쓰지 않음, 12-06) */}
            <div className="font-mono text-sm">
              <CopyAddress value={UNIFIED_REDIRECT_NEW} />
            </div>
            <ol className="list-decimal space-y-2 pl-5" start={3}>
              <li>
                구성의 <strong className="text-slate-100">config_id</strong>와 앱 ID·시크릿을 설정 화면에 넣고 <strong className="text-slate-100">통합 로그인으로 연결하기</strong>를 누릅니다.
              </li>
            </ol>
          </div>
        </div>

        <div className="flex justify-end">
          <Link
            href="/admin/automation/instagram/settings"
            className="max-sm:min-h-[44px] inline-flex items-center gap-1.5 px-5 py-2.5 text-base font-bold rounded-lg bg-pink-700 hover:bg-pink-800 text-white transition-colors"
          >
            설정 화면으로 가기 →
          </Link>
        </div>
      </section>

      {/* 4. 자주 묻는 질문 */}
      <section className={`p-5 sm:p-6 space-y-4 ${box}`} aria-labelledby="guide-faq">
        <h2 id="guide-faq" className="text-xl sm:text-2xl font-bold text-slate-100">❓ 자주 묻는 질문</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 sm:p-5 rounded-lg bg-[#0d0f17] border border-[#262c3d] space-y-2">
            <h3 className="text-lg font-bold text-pink-300">Q. 연결할 때 &apos;차단된 URL&apos;이 떠요.</h3>
            <p className="leading-relaxed">
              Meta에 등록한 리디렉션 주소가 위 주소와 한 글자도 다르지 않은지 확인하세요. Facebook 방식은 <code>{FACEBOOK_REDIRECT_NEW}</code>, 통합 로그인 방식은 <code>{UNIFIED_REDIRECT_NEW}</code>입니다.
            </p>
          </div>

          <div className="p-4 sm:p-5 rounded-lg bg-[#0d0f17] border border-[#262c3d] space-y-2">
            <h3 className="text-lg font-bold text-pink-300">Q. 개인 계정도 쓸 수 있나요?</h3>
            <p>아니요. 인스타 앱 설정에서 비즈니스 또는 크리에이터 계정으로 바꾼 뒤 쓸 수 있습니다(무료).</p>
          </div>

          <div className="p-4 sm:p-5 rounded-lg bg-[#0d0f17] border border-[#262c3d] space-y-2">
            <h3 className="text-lg font-bold text-pink-300">Q. 예약한 글이 안 올라가요.</h3>
            <p>
              {IS_STANDALONE
                ? "설정 → ⏰ 예약 발행에 cron-job.org API 키를 저장했는지 확인하세요. 게시글 관리 위 상태가 「일시정지됨」이면 재개하세요."
                : "설정 → ⏰ 예약 발행의 실행 방식을 확인하세요. 게시글 관리 위 상태가 「일시정지됨」이면 재개하세요."}{" "}
              예약 시각이 24시간 넘게 지난 글은 자동으로 올리지 않습니다.
            </p>
          </div>

          <div className="p-4 sm:p-5 rounded-lg bg-[#0d0f17] border border-[#262c3d] space-y-2">
            <h3 className="text-lg font-bold text-pink-300">Q. AI 없이 내 사진으로만 올릴 수 있나요?</h3>
            <p>네. 새 글에서 「이미지 파일 직접 첨부」로 사진을 넣고 캡션을 쓰면 AI 없이 저장·예약·게시됩니다.</p>
          </div>

          <div className="p-4 sm:p-5 rounded-lg bg-[#0d0f17] border border-[#262c3d] space-y-2">
            <h3 className="text-lg font-bold text-pink-300">Q. 만든 이미지는 언제까지 남나요?</h3>
            <p>카드뉴스 기록과 이미지는 30일 뒤 자동으로 지워집니다. 오래 쓸 이미지는 PC에 따로 저장하세요.</p>
          </div>
        </div>
      </section>
    </div>
  );
}
