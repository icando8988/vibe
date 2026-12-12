import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { contentModelLabel, getContentModels } from "@/kits/shared/ai/content-models";
import { ApiKeyRow } from "@/kits/threads/components/settings/ApiKeyRow";
import { PhotoKeyCheckButton } from "@/kits/threads/components/settings/PhotoKeyCheckButton";
import { SchedulerModePicker } from "@/kits/threads/components/settings/SchedulerModePicker";
import { ThreadsMetaAddressSummary } from "@/kits/threads/components/settings/ThreadsMetaAddressSummary";
import { requireUser } from "@/kits/threads/lib/auth";
import { listSettingsKeys, PROVIDER_MAP } from "@/kits/threads/lib/apiKeys";
import { connectThreadsAccountAction, connectThreadsAccountNewCallbackAction, disconnectThreadsAccountAction } from "@/kits/threads/lib/actions/accounts";
import { saveManualModelAction } from "@/kits/threads/lib/actions/settings";
import { THREADS_REDIRECT_NEW, THREADS_REDIRECT_OLD } from "@/kits/threads/lib/oauthRedirect";
import { memberSchedulerState } from "@/kits/threads/lib/posts/memberScheduler";
import { createAdminClient } from "@/kits/threads/lib/supabase/admin";
import { getThreadsAccountForUser } from "@/kits/threads/lib/threads/memberAccount";
import type { ApiKeyProvider } from "@/kits/threads/types/database.types";
import { readAiPreferences } from "@/server/ai/preferences";
import styles from "./settings.module.css";

const LABELS: Record<ApiKeyProvider, string> = {
  threads_app_id: "Threads 앱 ID", threads_app_secret: "Threads 앱 시크릿 코드",
  openai: "OpenAI API 키", gemini: "Google Gemini API 키", perplexity: "Perplexity API 키",
  pixabay: "Pixabay API 키", pexels: "Pexels API 키", cronjob_org_api_key: "cron-job.org API 키",
};
// 주인님 지시(12-05 "사용 안해 삭제해줘"): 글 첨부 무료 사진은 Pixabay만. 저장된 Pexels 키가 있어도 여기서는 그리지 않는다(키 종류·저장소는 그대로).
const PHOTO_PROVIDERS = ["pixabay"] as const;
// 12-07 주인님: 다른 쓰레드 화면(매뉴얼·대시보드)처럼 어두운 바탕(#171717 위 #1f1f1f 카드), 글자는 밝게. 칸 구분은 왼쪽 색 선.
const SECTION = "space-y-3 rounded-xl border border-neutral-800 border-l-4 bg-[#1f1f1f] p-4 sm:p-5";
const NOTE = "text-sm text-neutral-300";
const BUTTON = "inline-flex min-h-11 items-center justify-center rounded-md border border-neutral-600 bg-neutral-800 px-3 text-xs font-semibold text-neutral-100 hover:bg-neutral-700";

export default async function SettingsPage({ searchParams }: {
  searchParams: Promise<{ connected?: string; error?: string; model?: string }>;
}) {
  const user = await requireUser();
  const [params, keySettings, account, scheduler, ai] = await Promise.all([
    searchParams,
    listSettingsKeys(),
    getThreadsAccountForUser(user.id),
    memberSchedulerState(createAdminClient() as unknown as SupabaseClient, user.id),
    readAiPreferences(),
  ]);
  const modelProvider = ai.status === "ok" ? ai.prefs.provider : null;
  const hasAlternateCallback = THREADS_REDIRECT_OLD() !== THREADS_REDIRECT_NEW;

  const keyRow = (provider: ApiKeyProvider) => (
    <ApiKeyRow key={provider} provider={provider} label={LABELS[provider]}
      item={keySettings.keys.get(PROVIDER_MAP[provider]) ?? { state: "unknown" }} writable={keySettings.writable} />
  );

  return (
    <div className={`${styles.settings} mx-auto max-w-2xl space-y-5 text-neutral-100`}>
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-white">API키등록·플랫폼연동</h1>
        <p className={NOTE}>Threads 계정을 연결하고, 게시글 작성과 예약에 사용할 키를 설정합니다.</p>
      </header>

      {params.connected && <p role="status" className="rounded-lg border border-emerald-500/50 bg-emerald-500/10 p-3 text-sm text-emerald-300">Threads 계정이 성공적으로 연결되었습니다.</p>}
      {params.error && <p role="alert" className="rounded-lg border border-red-500/50 bg-red-500/10 p-3 text-sm text-red-300">
        {params.error === "meta_app_missing" ? "Threads 앱 ID와 시크릿 코드를 먼저 등록해주세요." : "Threads 계정 연결에 실패했습니다. 다시 시도해주세요."}
      </p>}
      {!keySettings.writable && <p role="status" className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm text-amber-200">지금은 API 키를 변경할 수 없습니다. 저장소 상태를 확인해주세요.</p>}

      <section aria-labelledby="threads-connection-title" className={`${SECTION} border-l-blue-500`}>
        <ThreadsMetaAddressSummary />
        <div className="space-y-2 border-t border-neutral-800 pt-3">
          <h3 className="text-sm font-bold text-white">Threads 앱 ID · 시크릿 코드 입력</h3>
          <p className={NOTE}>Threads API 설정에서 확인한 값을 등록하세요.</p>
          {keyRow("threads_app_id")}
          {keyRow("threads_app_secret")}
        </div>
        <div className="space-y-2 border-t border-neutral-800 pt-3">
          <h3 className="text-sm font-bold text-white">Threads 계정 연결</h3>
          <p className={NOTE}>게시글을 올릴 Threads 계정을 연결합니다.</p>
          <div className="space-y-2 rounded-md border border-neutral-700 bg-neutral-900/60 p-3">
            {account ? (
              <>
                <p className={NOTE}>연결된 계정</p>
                <p className="text-base font-semibold text-white">@{account.username ?? account.threads_user_id}</p>
                {account.source === "shared" && account.connected_via && account.connected_via !== "auto-threads-posting" && (
                  <p className={NOTE}>다른 프로그램({account.connected_via})에서 연결한 계정을 함께 사용 중입니다.</p>
                )}
                {account.token_expires_at && <p className={NOTE}>토큰 만료: {new Date(account.token_expires_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}</p>}
                <p className={NOTE}>연결을 해제하면 이 계정을 함께 쓰는 다른 Threads 프로그램에서도 해제됩니다.</p>
                <div className="flex flex-wrap gap-2">
                  <form action={disconnectThreadsAccountAction}>
                    <button className="min-h-11 rounded-md bg-red-700 px-3 text-xs font-semibold text-white" type="submit">연결 해제</button>
                  </form>
                  <form action={connectThreadsAccountNewCallbackAction}>
                    <button className={BUTTON} type="submit">{hasAlternateCallback ? "새 주소로 다시 연결" : "다시 연결"}</button>
                  </form>
                </div>
              </>
            ) : (
              <>
                <p className={NOTE}>게시글을 자동으로 게시하려면 먼저 Threads 계정을 연결해주세요.</p>
                <div className="flex flex-wrap gap-2">
                  <form action={connectThreadsAccountAction}><button className={BUTTON} type="submit">Threads 계정 연결하기</button></form>
                  {hasAlternateCallback && <form action={connectThreadsAccountNewCallbackAction}>
                    <button className={BUTTON} type="submit">새 주소로 연결</button>
                  </form>}
                </div>
              </>
            )}
            {hasAlternateCallback && <p className={NOTE}>Meta 앱에 새 콜백 주소를 등록한 뒤 새 주소로 연결할 수 있습니다.</p>}
          </div>
        </div>
      </section>

      <section aria-labelledby="threads-ai-title" className={`${SECTION} border-l-indigo-400`}>
        <h2 id="threads-ai-title" className="text-base font-bold text-white">콘텐츠 생성 AI 키</h2>
        <p className={NOTE}>게시글 작성, 카드뉴스 이미지 생성, 실시간 주제 수집에 쓰는 키입니다.</p>
        {(["openai", "gemini", "perplexity"] as const).map(keyRow)}
        {ai.status === "ok" && modelProvider && (
          <form id="manual-model" action={saveManualModelAction} className="grid grid-cols-1 items-center gap-2 rounded-md border border-neutral-700 bg-neutral-900/60 p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
            <label htmlFor="threads-content-model" className="text-sm font-semibold text-white">수동 글쓰기 모델</label>
            <select id="threads-content-model" name="model" defaultValue={ai.prefs.models[modelProvider]} disabled={ai.storage !== "ready"}
              aria-describedby="threads-content-model-scope"
              className="min-h-11 w-full min-w-0 rounded-md border border-neutral-600 bg-neutral-950 px-2 text-sm text-neutral-100">
              {getContentModels(modelProvider).map((model) => <option key={model.value} value={model.value}>{contentModelLabel(model)}</option>)}
            </select>
            <button className={`${BUTTON} justify-self-end`} type="submit" disabled={ai.storage !== "ready"}>저장</button>
            <p id="threads-content-model-scope" className="text-xs text-neutral-400 sm:col-span-full">이 선택은 공용 AI 설정이라 콘텐츠 배포 글 생성에도 적용됩니다.</p>
          </form>
        )}
        {params.model === "saved" && <p className={NOTE} role="status">글쓰기 모델을 저장했습니다.</p>}
        {params.model === "failed" && <p className="text-sm text-red-400" role="alert">글쓰기 모델을 저장하지 못했습니다.</p>}
      </section>

      <section aria-labelledby="threads-photos-title" className={`${SECTION} border-l-emerald-500`} data-photo-keys>
        <h2 id="threads-photos-title" className="text-base font-bold text-white">글 첨부 무료 사진 (선택)</h2>
        <p className={NOTE}>
          새 글에 무료 사진을 추가할 때 씁니다. {" "}
          <a href="https://pixabay.com/api/docs/" target="_blank" rel="noopener noreferrer" className="font-semibold text-amber-400 underline hover:text-amber-300">Pixabay 키 받기</a>
        </p>
        {PHOTO_PROVIDERS.map(keyRow)}
        {PHOTO_PROVIDERS.filter((provider) => {
          const state = keySettings.keys.get(PROVIDER_MAP[provider])?.state;
          return state === "registered" || state === "server_env" || state === "mine" || state === "shared";
        }).map((provider) => <PhotoKeyCheckButton key={`check-${provider}`} provider={provider} />)}
      </section>

      <section aria-labelledby="threads-schedule-title" className={`${SECTION} border-l-amber-500`}>
        <h2 id="threads-schedule-title" className="text-base font-bold text-white">예약 발행</h2>
        <p className={NOTE}>예약한 게시글을 정해진 시각에 올리는 방식을 선택합니다.</p>
        <SchedulerModePicker initialMode={scheduler.mode} platformAvailable={scheduler.platformAvailable} hasKey={scheduler.hasKey} />
        <h3 className="text-sm font-bold text-white">cron-job.org API 키</h3>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-neutral-300">
          <li><a className="font-semibold text-amber-400 underline hover:text-amber-300" href="https://console.cron-job.org/signup" target="_blank" rel="noopener noreferrer">cron-job.org</a>에서 가입하고 이메일 인증 후 로그인하세요.</li>
          <li>Settings → API → Create API key에서 키를 만들고 아래에 저장하세요. IP 제한은 켜지 마세요.</li>
        </ol>
        {keyRow("cronjob_org_api_key")}
      </section>

      <section aria-labelledby="threads-manual-title" className={`${SECTION} border-l-violet-400`}>
        <h2 id="threads-manual-title" className="text-base font-bold text-white">연동 매뉴얼</h2>
        <p className={NOTE}>API 키 발급과 Threads 계정 연동 방법을 확인합니다.</p>
        <Link className={BUTTON} href="/admin/automation/threads/guide">Threads 연동 매뉴얼 열기</Link>
      </section>
    </div>
  );
}
