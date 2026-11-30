import type { Metadata } from "next";
import Link from "next/link";
import { StatusNotice } from "../../components/status-notice";
import { decideDistributionAccess } from "@/components/distribution-console/access";
import { ReadStateNotice } from "@/components/distribution-console/write-notice-view";
import { getViewer } from "@/lib/auth/viewer";
import { isWriteConfigured, loadContentList, loadJobs } from "@/server/distribution/content-page";
import { jobNeedsAttention, jobStatusText } from "@/server/distribution/jobs-dto";
import styles from "./distribution/overview.module.css";
import { PageMain } from "../_components/page-main";

export const metadata: Metadata = { title: "관리 홈", robots: { index: false, follow: false } };
// 운영 데이터 경로: 정적 생성·공유 캐시 금지
export const dynamic = "force-dynamic";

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

  const [jobs, contents] = await Promise.all([loadJobs(), loadContentList()]);
  const needsAttention = jobs.status === "ok"
    ? jobs.data.filter(jobNeedsAttention).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    : [];
  const titles = new Map(contents.status === "ok" ? contents.data.map((content) => [content.id, content.title]) : []);
  const distributionPath = "/admin/distribution";

  return (
    <PageMain title="관리 홈">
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
            <p className="ds-muted">최근 게시 작업 기준 · 확인 필요 {needsAttention.length}건</p>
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
      <section aria-labelledby="admin-distribution" className="dc-admin-entry">
        <div className={styles.sectionHead}>
          <h2 id="admin-distribution">콘텐츠 배포</h2>
          <Link href="/admin/distribution">콘텐츠 배포 홈</Link>
        </div>
        <p className="ds-muted">자동 게시·예약은 열려 있지 않습니다.</p>
        <ul>
          {isWriteConfigured() && contents.status === "ok" ? (
            <li><Link href={`${distributionPath}/contents/new`}>새 원고 작성</Link></li>
          ) : null}
          <li><Link href={`${distributionPath}/contents`}>원고 보관함</Link></li>
          <li><Link href={`${distributionPath}/connections`}>채널 계정 연결</Link></li>
        </ul>
      </section>
    </PageMain>
  );
}
