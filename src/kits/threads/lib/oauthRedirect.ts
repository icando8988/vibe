import { THREADS_CALLBACK_PATH } from "@/server/distribution/threads/oauth/endpoints";
import { IS_STANDALONE, SITE_URL } from "./deployment";
// 옛 *.vercel.app 주소 삭제 대비(2026-10-16, docs/OLD_DOMAIN_RETIREMENT_PLAN_20261016.md, 기준 구현 threads-comment-reply):
// 회원 본인 Meta 앱에 등록된 콜백이 옛 주소(환경변수)일 수도, 새 주소일 수도 있어 두 주소를 모두 지원한다.
// 인증 요청과 토큰 교환의 redirect_uri는 같아야 하므로, 콜백은 어느 주소로 돌아왔는지(via=old)로 판정한다.
// 독립 운영 모드(수강생 배포 키트): 설치한 사이트 주소(NEXT_PUBLIC_SITE_URL)를 쓰고 옛 주소 환경변수는 보지 않는다.
export const SITE_ORIGIN = IS_STANDALONE ? SITE_URL : "https://auto-threads-posting.buylife.xyz";
// 2026-12-05 사이트 이식판: 실제 연결(공용 OAuth, src/server/distribution/threads/oauth)은 NEXT_PUBLIC_SITE_URL + THREADS_CALLBACK_PATH
// (/api/distribution/oauth/threads/callback)를 redirect_uri로 보낸다. 안내 화면이 그 값과 다른 주소를 보여 주면 Meta가 redirect_uri 불일치로
// 거절하므로 같은 상수를 쓴다(CC-BACKEND-01). 키트 옛 콜백(/api/automation/threads/callback)은 공용 콜백으로 넘기는 길로만 남는다.
const CALLBACK_PATH = THREADS_CALLBACK_PATH;

export const THREADS_REDIRECT_NEW = `${SITE_ORIGIN}${CALLBACK_PATH}`;

/** 회원 앱에 예전부터 등록된 콜백(옛 주소). 환경변수가 없으면 새 주소와 같다. */
export function THREADS_REDIRECT_OLD(): string {
  return (!IS_STANDALONE && process.env.THREADS_REDIRECT_URI) || THREADS_REDIRECT_NEW;
}

export type CallbackMode = "old" | "new";

export function THREADS_REDIRECT_FOR(mode: CallbackMode): string {
  return mode === "new" ? THREADS_REDIRECT_NEW : THREADS_REDIRECT_OLD();
}
