import type { Metadata } from "next";
import Link from "next/link";
import { StatusNotice } from "../../components/status-notice";
import { decideDistributionAccess } from "@/components/distribution-console/access";
import { ReadStateNotice } from "@/components/distribution-console/write-notice-view";
import { getViewer } from "@/lib/auth/viewer";
import { loadContentList, loadJobs } from "@/server/distribution/content-page";
import { loadRoleRequests, type RoleListResult } from "@/server/admin-roles/service";
import { jobNeedsAttention, jobStatusText } from "@/server/distribution/jobs-dto";
import styles from "./distribution/overview.module.css";
import { PageMain } from "../_components/page-main";

export const metadata: Metadata = { title: "관리 홈", robots: { index: false, follow: false } };
// 운영 데이터 경로: 정적 생성·공유 캐시 금지
export const dynamic = "force-dynamic";

/** 권한 목록을 읽지 못했을 때 안내. 건수 0으로 오해하지 않게 상태별로 따로 말한다. */
const ROLE_READ_TEXT: Record<Exclude<RoleListResult["status"], "ok">, string> = {
  denied: "권한 목록을 볼 수 있는 상태가 아닙니다.",
  not_ready: "권한 데이터 연결이 설정되지 않아 건수를 불러올 수 없습니다.",
  error: "권한 목록을 불러오지 못했습니다.",
};

export default async function AdminPage() {
  const viewer = await getViewer();
  const access = decideDistributionAccess(viewer);

  if (!access.allowed) {
    // 운영 데이터·건수·관리 메뉴 구조를 노출하지 않는다.
    return (
      <PageMain title="관리자 전용">
        <StatusNotice tone="warning" title="관리자 확인이 필요합니다">
          <p>
            {access.reason === "auth_not_configured"
              ? "관리자 인증이 아직 연결되지 않았습니다. 이 화면은 관리자 확인 후에만 열립니다."
              : "관리자 권한이 필요합니다."}
          </p>
        </StatusNotice>
      </PageMain>
    );
  }

  // 권한 승인 대기 = pending, active 행만(거절·정지 제외, Master msg_4588d636c1bf)
  const [jobs, contents, roles] = await Promise.all([loadJobs(), loadContentList(), loadRoleRequests()]);
  const needsAttention = jobs.status === "ok"
    ? jobs.data.filter(jobNeedsAttention).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    : [];
  const titles = new Map(contents.status === "ok" ? contents.data.map((content) => [content.id, content.title]) : []);
  const distributionPath = "/admin/distribution";

  return (
    // 좁은 폭에서 '확|인', '기|준'처럼 낱말 가운데가 끊겨 낱말 단위 줄바꿈을 켠다(r2 건수 문장 측정 30경우)
    <PageMain title="관리 홈" keepAll>
      <p><Link className="ds-button ds-button--secondary" href="/">작심천일 Home</Link></p>
      <section aria-labelledby="admin-attention" className="dc-admin-entry">
        <div className={styles.sectionHead}>
          <h2 id="admin-attention">확인할 게시 작업</h2>
          <Link href={`${distributionPath}/jobs`}>게시 작업 전체 보기</Link>
        </div>
        {jobs.status !== "ok" ? (
          <ReadStateNotice status={jobs.status} what="게시 작업" />
        ) : (
          <>
            <p className="ds-muted">최근 게시 작업 기준&nbsp;· 확인 필요 {needsAttention.length}건</p>
            {needsAttention.length === 0 ? (
              <p>현재 확인이 필요한 게시 작업이 없습니다.</p>
            ) : (
              <ul className={styles.rows}>
                {needsAttention.slice(0, 5).map((job) => (
                  <li key={job.id}>
                    <Link href={`${distributionPath}/jobs/${job.id}`}>
                      {titles.get(job.contentId) || "게시 작업"}
                    </Link>
                    <span>{job.channel} · {jobStatusText(job)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
      {/* 콘텐츠 배포 진입 영역은 뺐다(Master msg_c0fbbf04a44d). 권한 승인 목록·조치는 /admin/roles 한 화면(Backend)에서만 한다. */}
      <section aria-labelledby="admin-roles" className="dc-admin-entry">
        <div className={styles.sectionHead}>
          <h2 id="admin-roles">관리자 권한 승인</h2>
          <Link href="/admin/roles">권한 승인 화면</Link>
        </div>
        {roles.status === "ok" ? (
          <p className="ds-muted">승인 대기 기준&nbsp;· 확인 필요 {roles.rows.filter((row) => row.status === "pending" || row.status === "active").length}건</p>
        ) : (
          <p className="ds-muted">{ROLE_READ_TEXT[roles.status]}</p>
        )}
      </section>
    </PageMain>
  );
}
