import Link from "next/link";
import type { ReactNode } from "react";
import { PageMain } from "@/app/_components/page-main";
import type { AdminBandSpec } from "@/components/admin/admin-photo-band";
import { StatusNotice } from "@/components/status-notice";
import { getViewer } from "@/lib/auth/viewer";
import { transactionsEnabled } from "@/lib/env";
import { getLiveSwitch } from "@/server/participations/admin-service";
import { liveSummary, parseLiveSwitch, type Badge, type LiveSwitch } from "./labels";

/** ADMIN-R3: 회원 신청이 실제로 열려 있는지(배포 설정 + DB 스위치). 꺼짐 안내를 이 값으로만 보인다. */
export async function liveState(actorId: string): Promise<{ env: boolean; sw: LiveSwitch | null; live: boolean; text: string }> {
  const env = transactionsEnabled();
  const r = await getLiveSwitch({ actorId });
  const sw = r.ok ? parseLiveSwitch(r.detail) : null;
  return { env, sw, ...liveSummary(env, sw ? sw.liveEnabled : null) };
}

/** 상단 메뉴 '참여·입금' 첫 화면의 사진 띠(관리자 C안, 사진 위 글 없음). */
export const PARTICIPATION_BAND: AdminBandSpec = {
  kicker: "참여·입금",
  photo: "adminSea",
  position: "62% 38%",
  lead: "캠페인별 신청, 계좌 입금 확인, 환불을 처리합니다.",
};

/**
 * 세 화면 공용 문지기: 로그인 + 승인(approved) + admin 역할. 통과하면 actorId(세션 사용자 번호), 아니면 그 화면에 낼 안내.
 * 하위 화면(신청·입금, 알림 대기열)은 띠 없이 경로 줄 + 제목(관리자 C안 규칙).
 */
export async function participationGate(title: string, returnTo: string, withBand: boolean): Promise<{ actorId: string } | { page: ReactNode }> {
  const viewer = await getViewer();
  if (viewer.kind === "member" && viewer.approval === "approved" && viewer.roles.includes("admin")) return { actorId: viewer.userId };
  const body = (
    <StatusNotice tone="warning" title="승인된 관리자만 이용할 수 있습니다">
      {viewer.kind === "anonymous" && viewer.reason === "not_signed_in" ? (
        <Link className="ds-text-link" href={{ pathname: "/login", query: { returnTo } }}>로그인</Link>
      ) : null}
    </StatusNotice>
  );
  return { page: withBand ? <PageMain title={title} band={PARTICIPATION_BAND}><div className="ds-pp-page">{body}</div></PageMain> : <SubMain title={title}>{body}</SubMain> };
}

/** 하위 화면 틀: 경로 줄(참여·입금 ›) + h1. PageMain과 같은 랜드마크·본문 바로가기 대상. */
export function SubMain({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main id="main-content" tabIndex={-1} className="ds-main">
      <div className="ds-container ds-section app-prose ds-pp-page">
        <p className="ds-pp-crumb"><Link href="/admin/participation">참여·입금</Link> › {title}</p>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}

/** 실거래 꺼짐 안내(쉬운 말, Design 시안 4절). */
export function OffNotice({ title = "지금은 실제 돈을 받지 않습니다", children }: { title?: string; children: ReactNode }) {
  return (
    <div className="ds-notice ds-notice--warning ds-pp-off">
      <strong className="ds-notice-title">{title}</strong>
      <div>{children}</div>
    </div>
  );
}

/** 처리 뒤 안내(?notice=done). 서버가 화면을 다시 그린 뒤 위쪽에 한 번 보인다. */
export function DoneNotice({ show }: { show: boolean }) {
  return show ? <StatusNotice tone="info" title="처리했습니다" announce><p>바뀐 내용이 아래 목록에 반영되었습니다.</p></StatusNotice> : null;
}

const TONE_CLASS: Record<Badge["tone"], string> = {
  todo: " ds-pp-badge--todo",
  ok: " ds-pp-badge--ok",
  bad: " ds-pp-badge--bad",
  off: " ds-pp-badge--off",
  plain: "",
};
export function PpBadge({ badge }: { badge: Badge }) {
  return <span className={`ds-pp-badge${TONE_CLASS[badge.tone]}`}>{badge.text}</span>;
}

/** 거르기 칩(링크). 지금 칩은 aria-current="page". */
export function PpChips({ label, items }: { label: string; items: { href: string; text: string; count: number | null; current: boolean }[] }) {
  return (
    <nav className="ds-pp-chips" aria-label={label}>
      {items.map((c) => (
        <Link key={c.href} href={c.href} aria-current={c.current ? "page" : undefined}>
          {c.text}{c.count === null ? null : <small>{c.count}</small>}
        </Link>
      ))}
    </nav>
  );
}
