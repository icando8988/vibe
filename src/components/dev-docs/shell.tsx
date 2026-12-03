import Link from "next/link";
import type { ReactNode } from "react";
import { PageMain } from "@/app/_components/page-main";
import { DENY_MESSAGE, type DenyReason } from "@/server/dev-docs/access-core";
import type { DevTab } from "@/server/dev-docs/model";
import { AdminPhotoBand, type AdminBandSpec } from "@/components/admin/admin-photo-band";
import { StatusNotice } from "../status-notice";
import styles from "./dev-docs.module.css";

export const DEV_DOCS_BASE = "/admin/dev-docs";

/** 메뉴 순서·이름은 운영지침 그대로(1~7). 탭마다 바로 열 수 있는 주소. */
export const DEV_DOCS_NAV: readonly { key: DevTab; href: string; label: string; mark: string }[] = [
  { key: "overview", href: `${DEV_DOCS_BASE}`, label: "한눈에 보기", mark: "▦" },
  { key: "in-progress", href: `${DEV_DOCS_BASE}/in-progress`, label: "개발 진행 중", mark: "▶" },
  { key: "done", href: `${DEV_DOCS_BASE}/done`, label: "개발완료", mark: "✓" },
  { key: "approval", href: `${DEV_DOCS_BASE}/approval`, label: "개발승인 대기중", mark: "?" },
  { key: "planned", href: `${DEV_DOCS_BASE}/planned`, label: "개발 예정", mark: "○" },
  { key: "requests", href: `${DEV_DOCS_BASE}/requests`, label: "관리자 실행요청", mark: "!" },
  { key: "guidelines", href: `${DEV_DOCS_BASE}/guidelines`, label: "지침 관리", mark: "≡" },
];

export function DevDocsDenied({ reason }: { reason: DenyReason }) {
  return (
    <PageMain title="관리자 전용">
      <StatusNotice tone="warning" title="관리자 확인이 필요합니다">
        <p>{DENY_MESSAGE[reason]}</p>
        {reason === "unauthenticated" ? (
          <p>
            <Link className="ds-text-link" href={{ pathname: "/login", query: { returnTo: DEV_DOCS_BASE } }}>
              로그인 후 관리 화면으로 이동
            </Link>
          </p>
        ) : null}
      </StatusNotice>
    </PageMain>
  );
}

function Nav({ tab }: { tab: DevTab }) {
  return (
    <div className="dc-nav-group">
      <p className="dc-nav-label">개발 문서 관리</p>
      <ul>
        {DEV_DOCS_NAV.map((item) => (
          <li key={item.key}>
            <Link href={item.href} aria-current={item.key === tab ? "page" : undefined}>
              <span className="dc-nav-mark" aria-hidden="true">
                {item.mark}
              </span>
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 승인된 관리자·구성원에게만 렌더하는 셸. 배포 콘솔(.dc-console) 틀을 재사용한다. */
export function DevDocsShell({
  tab,
  title,
  description,
  projectName,
  local,
  crumbs = [],
  flash,
  band,
  children,
}: {
  tab: DevTab;
  title: string;
  description?: ReactNode;
  projectName?: string;
  local?: boolean;
  crumbs?: ReadonlyArray<{ href?: string; label: string }>;
  flash?: { ok?: string; err?: string };
  /** 개발 문서 첫 화면의 사진 띠(A안). 띠가 h1·설명을 맡는다. */
  band?: AdminBandSpec;
  children: ReactNode;
}) {
  return (
    <main id="main-content" tabIndex={-1} className="ds-main dc-console">
      {band ? <AdminPhotoBand {...band} title={title} /> : null}
      <div className="dc-frame">
        <div className="dc-topline">
          <nav aria-label="현재 위치" className="dc-bread">
            <Link href="/admin">관리</Link>
            <span aria-hidden="true">/</span>
            <Link href={DEV_DOCS_BASE}>개발 문서 관리</Link>
            {crumbs.map((c) => (
              <span key={c.label} className="dc-bread-item">
                <span aria-hidden="true">/</span>
                {c.href ? <Link href={c.href}>{c.label}</Link> : <span aria-current="page">{c.label}</span>}
              </span>
            ))}
          </nav>
          <span className="dc-status-chip">
            <span className="dc-status-dot" aria-hidden="true" />
            {projectName ? `프로젝트: ${projectName}` : "프로젝트 미등록"}
            {local ? " · 로컬 시험 원본" : ""}
          </span>
        </div>
        <details className="dc-mobile-nav">
          <summary>개발 문서 관리 메뉴 · 현재: {title}</summary>
          <nav aria-label="개발 문서 관리 메뉴(모바일)">
            <Nav tab={tab} />
          </nav>
        </details>
        <div className="dc-shell">
          <aside className="dc-sidebar">
            <p className="dc-brand">
              개발 문서 관리
              <small>작업 현황 · 승인 · 실행 요청 · 지침</small>
            </p>
            <nav aria-label="개발 문서 관리 메뉴">
              <Nav tab={tab} />
            </nav>
            <p className="dc-aside-note">승인된 개발 작업은 담당 CLI 작업함에 표시됩니다. 실행 결과는 담당 세션이 기록합니다.</p>
          </aside>
          <div className={`dc-content ${styles.content}`}>
            {band ? null : (
              <header className="dc-pagehead">
                <div>
                  <h1>{title}</h1>
                  {description ? <p className="dc-lead">{description}</p> : null}
                </div>
              </header>
            )}
            {flash?.ok ? (
              <StatusNotice tone="info" title="처리했습니다" announce>
                <p>{flash.ok}</p>
              </StatusNotice>
            ) : null}
            {flash?.err ? (
              <StatusNotice tone="error" title="처리하지 못했습니다" announce>
                <p>{flash.err}</p>
              </StatusNotice>
            ) : null}
            {children}
          </div>
        </div>
      </div>
    </main>
  );
}

/** 원본을 불러오지 못함 — 빈 목록과 구분한다. */
export function SourceError({ message }: { message: string }) {
  return (
    <StatusNotice tone="error" title="원본을 불러오지 못했습니다">
      <p>{message}</p>
      <p>목록이 비어 있는 것이 아니라 원본에 접근하지 못한 상태입니다. 연결이 돌아오면 다시 표시됩니다.</p>
    </StatusNotice>
  );
}

export function EmptyList({ what }: { what: string }) {
  return (
    <StatusNotice tone="info" title={`${what}이(가) 없습니다`}>
      <p>원본은 정상으로 불러왔고, 조건에 맞는 항목이 없습니다.</p>
    </StatusNotice>
  );
}

/** 프로젝트·역할 미등록 — 관리자에게 등록 방법을 안내한다. */
export function NoProject() {
  return (
    <StatusNotice tone="warning" title="등록된 프로젝트가 없습니다">
      <p>개발 문서 관리를 쓰려면 프로젝트와 역할·프로그램을 한 번 등록해야 합니다. 관리자 혼자 운영해도 됩니다.</p>
      <ol>
        <li>
          <code>docs/dev-management/project.json</code>에 프로젝트 ID·이름·역할·프로그램을 적습니다(현재 저장소의 실제 역할·프로그램이 들어 있습니다).
        </li>
        <li>
          담당 세션이 <code>node scripts/dev-docs.mjs init --member &lt;관리자 user id&gt;</code>를 실행합니다. 운영 DB에는{" "}
          <code>DEV_DOCS_STORE=supabase</code>로 실행합니다(마이그레이션 적용 후).
        </li>
        <li>이 화면을 새로고침합니다.</li>
      </ol>
      <p>
        자세한 내용: <code>docs/dev-management/README.md</code>
      </p>
    </StatusNotice>
  );
}
