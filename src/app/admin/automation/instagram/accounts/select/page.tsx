import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/server/kit-instagram/lib/auth";
import { confirmInstagramAccountAction } from "@/server/kit-instagram/lib/actions/accounts";
import { PENDING_INSTAGRAM_CONNECTION_COOKIE, openPendingConnection } from "@/server/kit-instagram/lib/instagram/pendingConnection";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

// Facebook OAuth 콜백에서 넘어오는 페이지 선택 화면. Make의 "연결할 페이지/프로필 선택" 단계와
// 동일한 역할 — 여러 Facebook 페이지를 관리하는 경우 어떤 인스타그램 계정으로 연결할지 직접 고른다.
export default async function SelectInstagramAccountPage() {
  const user = await requireUser();

  const cookieStore = await cookies();
  const raw = cookieStore.get(PENDING_INSTAGRAM_CONNECTION_COOKIE)?.value;

  if (!raw) {
    redirect(`/admin/automation/instagram/settings?error=connect_failed&reason=${encodeURIComponent("연결 세션이 만료되었습니다. 다시 시도해주세요.")}`);
  }

  // 콜백은 쿠키를 봉투(sealPendingConnection, 회원 id에 묶임)로 넣는다. JSON.parse로 바로 읽으면 늘 실패해
  // Facebook 방식 연결이 마지막 단계에서 막혔다(2026-12-05). 선택 확정(confirmInstagramAccountAction)과 같은 함수로 연다.
  const pending = openPendingConnection(user.id, raw);
  if (!pending) {
    redirect(`/admin/automation/instagram/settings?error=connect_failed&reason=${encodeURIComponent("연결 세션을 해석하지 못했습니다. 다시 시도해주세요.")}`);
  }

  // 통합 로그인(주인님 12-05 결정)은 Facebook 페이지 없이 계정을 찾는다 — 후보의 pageName이 비고 pageId가 인스타 계정 id(Backend 약속).
  const unified = pending.authMethod === "unified_login";

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="mb-2 text-2xl font-semibold text-slate-100">연결할 인스타그램 계정 선택</h1>
      <p className="mb-6 text-sm text-neutral-600">
        {unified
          ? "통합 로그인으로 권한을 받은 인스타그램 비즈니스 계정 목록입니다. 게시글을 올릴 계정을 선택해주세요."
          : "Facebook 계정에서 관리 중인 페이지 중, 인스타그램 비즈니스 계정이 연결된 페이지 목록입니다. 게시글을 올릴 계정을 선택해주세요."}
      </p>

      <div className="space-y-3">
        {pending.candidates.map((c) => (
          <form key={c.pageId} action={confirmInstagramAccountAction}>
            <input type="hidden" name="pageId" value={c.pageId} />
            <button
              type="submit"
              className="flex w-full items-center justify-between rounded-lg border border-neutral-200 bg-white p-4 text-left transition-colors hover:border-neutral-900 hover:bg-neutral-50"
            >
              <div>
                <p className="text-sm font-medium text-neutral-900">@{c.igUsername}</p>
                <p className="mt-1 text-xs text-neutral-500">{unified || !c.pageName ? "통합 로그인(페이지 없음)" : `Facebook 페이지: ${c.pageName}`}</p>
              </div>
              <span className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white">
                이 계정으로 연결
              </span>
            </button>
          </form>
        ))}
      </div>
    </div>
  );
}
