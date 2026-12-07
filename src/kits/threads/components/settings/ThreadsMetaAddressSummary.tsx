import { CopyAddress } from "@/kits/threads/components/settings/CopyAddress";
import { SITE_ORIGIN, THREADS_REDIRECT_NEW, THREADS_REDIRECT_OLD } from "@/kits/threads/lib/oauthRedirect";

export function ThreadsMetaAddressSummary() {
  const domain = URL.canParse(SITE_ORIGIN) ? new URL(SITE_ORIGIN).host : null;
  const oldRedirect = THREADS_REDIRECT_OLD();
  return (
    <div className="space-y-3">
      <h2 id="threads-connection-title" className="text-base font-bold text-white">Threads 연결 설정 · 연결법</h2>
      <p className="text-sm text-neutral-300">Meta 개발자 센터의 내 앱에서 다음 값을 등록한 뒤 각 화면에서 저장하세요.</p>
      <ol className="list-decimal space-y-3 pl-5 text-sm marker:font-bold marker:text-blue-400">
        <li className="space-y-1.5">
          <p className="font-semibold text-white">앱 설정 → 기본 설정 → 앱 도메인</p>
          {domain ? <CopyAddress value={domain} /> : <p className="text-neutral-300">사이트 주소 설정을 확인하세요.</p>}
        </li>
        <li className="space-y-1.5">
          <p className="font-semibold text-white">이용 사례 → Threads API 액세스 → 리디렉션 콜백 URL</p>
          {domain && <CopyAddress value={THREADS_REDIRECT_NEW} />}
          {domain && oldRedirect !== THREADS_REDIRECT_NEW && <CopyAddress value={oldRedirect} />}
        </li>
        <li>
          <p className="font-semibold text-white">Threads 앱 ID 확인</p>
          <p className="text-neutral-300">Threads API 설정의 앱 ID와 시크릿 코드를 사용합니다. 앱 대시보드의 Facebook 앱 ID와 다른 값입니다.</p>
        </li>
        <li>
          <p className="font-semibold text-white">Threads 계정을 테스터로 추가</p>
          <p className="text-neutral-300">Meta 앱에서 본인 계정을 테스터로 추가한 뒤 Threads의 설정 → 계정 → 웹사이트 권한 → 초대에서 수락하세요.</p>
        </li>
      </ol>
    </div>
  );
}
