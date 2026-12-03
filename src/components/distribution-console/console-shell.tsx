import Link from "next/link";
import type { ReactNode } from "react";
import { PageMain } from "@/app/_components/page-main";
import { AdminPhotoBand, type AdminBandSpec } from "@/components/admin/admin-photo-band";
import { StatusNotice } from "../status-notice";
import type { DistributionDenyReason } from "./access";
import { DotText } from "./dot-text";
import { CONSOLE_NAV, type ConsoleSection } from "./nav";

export type { ConsoleSection };

/**
 * 거부 화면. 콘솔 메뉴·건수·운영 데이터 구조를 노출하지 않는다.
 */
export function DistributionDenied({ reason }: { reason: DistributionDenyReason }) {
  const message: Record<DistributionDenyReason, string> = {
    auth_not_configured: "관리자 인증이 아직 연결되지 않았습니다. 이 화면은 관리자 확인 후에만 열립니다.",
    unauthenticated: "로그인한 관리자만 이용할 수 있습니다.",
    forbidden: "관리자 권한이 필요합니다.",
    not_approved: "콘텐츠 배포는 승인된 관리자만 이용할 수 있습니다. 계정 승인 상태를 확인해 주세요.",
  };
  return (
    <PageMain title="관리자 전용">
      <StatusNotice tone="warning" title="관리자 확인이 필요합니다">
        <p>{message[reason]}</p>
        {reason === "unauthenticated" ? <p><Link className="ds-text-link" href="/login">회원 이용 안내로 이동</Link></p> : null}
      </StatusNotice>
    </PageMain>
  );
}

function NavGroups({ section, isRoot }: { section: ConsoleSection; isRoot: boolean }) {
  return (
    <>
      {CONSOLE_NAV.map((group) => (
        <div key={group.label} className="dc-nav-group">
          <p className="dc-nav-label">{group.label}</p>
          <ul>
            {group.items.map((item) => (
              <li key={item.key}>
                <Link href={item.href} aria-current={item.key === section ? (isRoot ? "page" : "true") : undefined}>
                  <span className="dc-nav-mark" aria-hidden="true">
                    {item.mark}
                  </span>
                  <DotText text={item.label} />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

/**
 * 승인된 관리자에게만 렌더하는 콘솔 셸(디자인 A — 콘텐츠 중심, AUTOPOST-DESIGN-A-013).
 * 페이지마다 접근 판정(D1) 후 호출한다. 단일 main 랜드마크(#main-content).
 * 구조: 경로·상태 줄 → (모바일) 접이식 메뉴 → [왼쪽 메뉴 | 페이지 머리(eyebrow·h1·설명·대표 행동) → gate 안내 → 본문]
 * 모든 콘솔 스타일은 `.dc-console` 아래에 두어 공통 design.css(.ds-main h1 등)보다 의도적으로 우선한다(DQ-01).
 */
const LIVE_STATUS_TEXT = { open: "실제 게시 열림", closed: "실제 게시 닫힘", unknown: "실제 게시 확인 불가" } as const;

export function ConsoleShell({
  section,
  isRoot = false,
  title,
  eyebrow,
  description,
  actions,
  crumbs = [],
  gateNotice,
  liveStatus,
  band,
  children,
}: {
  section: ConsoleSection;
  isRoot?: boolean;
  title: string;
  /** 제목 위 작은 분류 문구(A안 eyebrow) */
  eyebrow?: string;
  /** 제목 아래 한 줄 설명 */
  description?: ReactNode;
  /** 페이지 머리 오른쪽 대표 행동(링크·비활성 버튼). 실제 동작이 없으면 넣지 않는다. */
  actions?: ReactNode;
  crumbs?: ReadonlyArray<{ href?: string; label: string }>;
  /**
   * 기본 "준비 전·실제 게시 gate 닫힘" 안내 대신 쓸 화면별 안내(R010-06).
   * 실제로 동작하는 관리 기능(예: 토큰 관리)이 있는 화면이 그 결과를 샘플로 부정하지 않도록 한다. live gate 안내는 유지해야 한다.
   */
  gateNotice?: ReactNode;
  /**
   * 위 줄 '실제 게시' 상태(게시 스위치 상태 함수의 Threads 실제 열림 값). 주지 않은 화면은 상태를 짐작하지 않고 표시하지 않는다
   * (예전 고정 글 '실제 게시 gate 닫힘'은 스위치를 켜면 사실과 달라져 뺐다, Tester msg_97a31ca286d1·Claude-master msg_a0c3120bca89).
   */
  liveStatus?: "open" | "closed" | "unknown";
  /** 상단 메뉴 첫 화면(대시보드)의 사진 띠(A안). 띠가 h1·설명을 맡고 페이지 머리에는 대표 행동만 남는다. */
  band?: AdminBandSpec;
  children: ReactNode;
}) {
  return (
    <main id="main-content" tabIndex={-1} className="ds-main dc-console">
      {band ? <AdminPhotoBand {...band} title={title} /> : null}
      <div className="dc-frame">
        <div className="dc-topline">
          <nav aria-label="현재 위치" className="dc-bread">
            {/* 경로 줄은 "콘텐츠 배포"부터(관리 홈 제거, Design 사양 2절) */}
            <Link href="/admin/distribution">콘텐츠 배포</Link>
            {crumbs.map((c) => (
              <span key={c.label} className="dc-bread-item">
                <span aria-hidden="true">/</span>
                {c.href ? <Link href={c.href}><DotText text={c.label} /></Link> : <span aria-current="page"><DotText text={c.label} /></span>}
              </span>
            ))}
          </nav>
          {liveStatus ? (
            <span className="dc-status-chip">
              <span className="dc-status-dot" aria-hidden="true" />
              {LIVE_STATUS_TEXT[liveStatus]}
            </span>
          ) : null}
        </div>
        <details className="dc-mobile-nav">
          <summary>메뉴 · 현재: {title}</summary>
          <nav aria-label="콘텐츠 배포 메뉴(모바일)">
            <NavGroups section={section} isRoot={isRoot} />
          </nav>
        </details>
        <div className="dc-shell">
          <aside className="dc-sidebar">
            <p className="dc-brand">
              콘텐츠 배포
              <small>원문 하나에서 세 채널로</small>
            </p>
            <nav aria-label="콘텐츠 배포 메뉴">
              <NavGroups section={section} isRoot={isRoot} />
            </nav>
            <p className="dc-aside-note">공통 원문을 채널마다 따로 검토합니다. 토큰·비밀값과 실적·성공 데이터는 표시하지 않습니다.</p>
          </aside>
          <div className="dc-content">
            {band ? (
              actions ? <div className="dc-pagehead"><div className="dc-pagehead-actions">{actions}</div></div> : null
            ) : (
              <header className="dc-pagehead">
                <div>
                  {eyebrow ? <p className="dc-eyebrow">{eyebrow}</p> : null}
                  <h1><DotText text={title} /></h1>
                  {description ? <p className="dc-lead">{description}</p> : null}
                </div>
                {actions ? <div className="dc-pagehead-actions">{actions}</div> : null}
              </header>
            )}
            {gateNotice ?? (
              /* 기본 안내: 쓰레드 '지금 발행'(T2)·게시 스위치 화면이 생긴 뒤의 실제 동작 기준. 화면 글에 'gate' 낱말 없음(Design msg_ca28b7ce5d20). */
              <StatusNotice tone="info" title="지금 쓸 수 있는 게시 방법">
                <p>예약 자동 게시는 아직 없습니다.</p>
                <ul>
                  <li>Blog: 사람이 외부에서 게시하고, 게시한 주소(증거)를 기록합니다.</li>
                  <li>
                    <DotText text="Threads: 승인된 초안을 원고 화면의 ‘지금 발행’ 단추로 실제 게시에 보냅니다. 게시 스위치·서버 설정·계정 연결 정보가 모두 준비돼야 실제로 올라갑니다." />
                  </li>
                  <li>
                    <DotText text="Instagram: 초안·검토·이미지 1장 선택·미디어 권리·계정 연결까지 쓸 수 있고, 실제 게시는 아직 없습니다." />
                  </li>
                </ul>
                <p>
                  <DotText text="원문·채널 초안·검토·작업은 연결된 서버에 저장하고 다시 불러옵니다. 서버 준비 전이거나 조회에 실패하면 화면마다 따로 알려 드립니다." />
                </p>
                <p>
                  <Link className="ds-text-link" href="/admin/distribution/controls">게시 스위치에서 지금 상태 보기</Link>
                </p>
              </StatusNotice>
            )}
            {children}
          </div>
        </div>
      </div>
    </main>
  );
}
