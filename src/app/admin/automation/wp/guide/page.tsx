import Link from "next/link";
import { requireProgramAccess } from "@/kits/wp/lib/access";
import { CodeLine } from "@/kits/wp/components/ui/CopyButton";
import { SITE_URL, KEYS_URL, KEYS_LABEL } from "@/kits/wp/lib/deployment";

// 구글 블로그 연결 안내(STEP 3)는 키트 원본 v1.01 문구를 사이트 주소로 옮겼다(2026-12-12, 연결 카드의 안내 단추가 여기로 온다).
const REDIRECT = `${SITE_URL}/api/automation/wp/oauth/google/callback`;
const A = "wp-inline-link font-bold text-[color:var(--wp)]";

export default async function GuidePage() {
  await requireProgramAccess();
  return (
    <div className="space-y-6">
      <section className="lp-card space-y-3">
        <h1 className="text-3xl font-black">워드프레스 자동화 사용 안내</h1>
        <ol className="list-decimal space-y-2 pl-5">
          <li><Link className="wp-inline-link" href="/admin/publish/settings">발행 허브 연결 설정</Link>에서 워드프레스 주소, 사용자 이름, 응용 프로그램 비밀번호를 저장합니다.</li>
          <li><Link className="wp-inline-link" href="/admin/automation/wp/write">원고 만들기</Link>에서 원고를 만들고 제목과 본문, 사진을 확인합니다.</li>
          <li>원고 편집에서 초안 전송, 바로 발행, 예약 중 원하는 작업을 선택합니다. 같은 글을 발행 허브에서 이미 보냈다면 워드프레스에 올라간 글을 이어서 편집합니다.</li>
        </ol>
      </section>

      <section id="step3" className="lp-card scroll-mt-24 space-y-3">
        <h2 className="text-xl font-black">🅑 구글 블로그 연결(처음 한 번)</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm leading-7">
          <li><a className={A} href="https://www.blogger.com" target="_blank" rel="noreferrer">blogger.com</a>에 블로그가 없으면 먼저 만듭니다.</li>
          <li><a className={A} href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">Google Cloud 콘솔</a> 상단에서 프로젝트(유튜브 자동화용 등 기존 프로젝트)를 선택하거나 <b>새 프로젝트</b>를 만듭니다.</li>
          <li>같은 프로젝트에서 <a className={A} href="https://console.cloud.google.com/apis/library/blogger.googleapis.com" target="_blank" rel="noreferrer">Blogger API v3</a>를 열고 <b>사용(사용 설정)</b> 버튼을 누릅니다.</li>
          <li>왼쪽 메뉴 <a className={A} href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">API 및 서비스 → 사용자 인증 정보</a>에서 <b>OAuth 클라이언트 ID(웹 애플리케이션)</b>를 열고, <b>승인된 리디렉션 URI</b>에 아래 주소를 <b>추가</b>한 뒤 저장합니다(기존 주소는 지우지 않음).</li>
        </ol>
        <CodeLine code={REDIRECT} />
        <ol className="list-decimal space-y-1 pl-5 text-sm leading-7" start={5}>
          <li>Client ID·Secret을 아직 안 넣었다면 <a className={A} href={KEYS_URL}>{KEYS_LABEL}</a>의 「구글 앱 Client ID·Secret(블로거)」 칸에 넣습니다. 내 계정에 저장되고, 같은 계정의 다른 채널 프로그램도 같이 씁니다.</li>
          <li><Link className={A} href="/admin/automation/wp/connect">블로그 연결</Link>에서 「구글 연결」 → 동의 화면에서 <b>블로그 권한에 체크</b> → 돌아오면 내 블로그를 고릅니다.</li>
          <li>실제로 보내려면 <Link className={A} href="/admin/publish/settings">발행 허브 연결 설정</Link>의 게시 스위치에서 <b>전체</b>와 <b>구글 블로그</b>가 모두 켜져 있어야 합니다(처음엔 꺼짐).</li>
        </ol>
        <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm">⚠️ <b>함정</b> — 구글 앱이 「테스트 중」이면 <b>7일마다 연결이 끊깁니다</b>(테스트 사용자 등록만으로는 유지되지 않습니다). 구글 콘솔 「대상 → 앱 게시」로 프로덕션으로 바꾼 뒤 다시 연결해 주세요.</p>
        <p className="rounded-2xl bg-sky-50 px-4 py-3 text-sm">💡 <b>팁</b> — 주소 반영에는 몇 분 걸릴 수 있습니다. 「redirect_uri_mismatch」가 나오면 주소를 한 글자도 다르지 않게 넣었는지 확인하고 5분 뒤 다시 눌러 주세요.</p>
        <p className="rounded-2xl bg-sky-50 px-4 py-3 text-sm">💡 <b>팁</b> — 구글 블로그는 이미지를 이 프로그램 저장소 주소로 불러옵니다. 실제로 발행된 글의 이미지는 발행일부터 1년 보관합니다.</p>
      </section>
    </div>
  );
}
