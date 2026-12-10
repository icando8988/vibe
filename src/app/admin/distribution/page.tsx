import Link from "next/link";
import { ConsoleShell } from "@/components/distribution-console/console-shell";
import { denyUnlessDistributionAdmin } from "@/components/distribution-console/guard";
import { LIVE_GATE_OPEN } from "@/components/distribution-console/readiness";
import { ReadStateNotice } from "@/components/distribution-console/write-notice-view";
import { requireDistributionActor } from "@/server/distribution/actor";
import { getServiceRpcClient } from "@/server/distribution/blog/service";
import { listExtensionTokens } from "@/server/distribution/blog/token-service";
import { listConnections } from "@/server/distribution/connections/service";
import { isWriteConfigured, loadContentList, loadJobs } from "@/server/distribution/content-page";
import { jobNeedsAttention, jobStatusText } from "@/server/distribution/jobs-dto";
import { DotText } from "@/components/distribution-console/dot-text";
import { buildChannelCards, metricValue, type Fact } from "./dashboard-model";
import styles from "./overview.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "대시보드" };

const routes = {
  newContent: "/admin/distribution/contents/new",
  quick: "/admin/distribution/quick",
  topics: "/admin/distribution/topics",
  library: "/admin/distribution/contents",
  jobs: "/admin/distribution/jobs",
  connections: "/admin/distribution/connections",
};

const CHANNEL_NAME: Record<string, string> = { threads: "Threads", instagram: "Instagram", blog: "네이버 블로그" };
const dateTime = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" });

/** 상태 글 앞 모양(Design 사양 1-1): 실제 값 ●, 연결 대기 ○, 오류 !, 해당 없음 –. 모양은 낭독하지 않고 글이 뜻을 전한다. */
const MARK: Record<Fact["tone"], string> = { value: "●", waiting: "○", error: "!", none: "–" };

function FactValue({ fact }: { fact: Fact }) {
  return (
    <dd className={fact.tone === "waiting" || fact.tone === "none" ? "ds-muted" : undefined} data-tone={fact.tone}>
      <span aria-hidden="true" className={styles.mark}>{MARK[fact.tone]}</span> {fact.text}
    </dd>
  );
}

/**
 * 대시보드(DIST-DASHBOARD, Design DESIGN-DIST-DASHBOARD-PROFILE-SPEC 3절, Master msg_170317deff37·msg_81c28decaead).
 * 순서: 전체 현황 → 채널 연결 상태 → 조치 필요 → 최근 원고·작업 → 콘텐츠 시작.
 * 실제 원고·작업·연결·확장 토큰 목록만 센다. 모르면 0을 쓰지 않고 "연결 전"·"조회 실패"로 나눈다.
 */
export default async function DistributionOverviewPage() {
  const denied = await denyUnlessDistributionAdmin();
  if (denied) return denied;

  const deps = { resolveActor: requireDistributionActor, getClient: getServiceRpcClient };
  const [contents, jobs, connections, tokens] = await Promise.all([loadContentList(), loadJobs(), listConnections(deps), listExtensionTokens(deps)]);
  const canWrite = isWriteConfigured() && contents.status === "ok";
  const contentRows = contents.status === "ok" ? contents.data : [];
  const jobRows = jobs.status === "ok" ? jobs.data : [];
  const titles = new Map(contentRows.map((content) => [content.id, content.title]));
  const recentJobs = [...jobRows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);
  const attentionJobs = jobRows.filter(jobNeedsAttention);
  const cards = buildChannelCards(connections, tokens, LIVE_GATE_OPEN);
  const attentionConnections = connections.status === "ok"
    // Instagram 연결 화면은 지웠다(주인님 12-06) — 다시 연결할 화면이 있는 Threads만 조치 목록에 올린다.
    ? connections.connections.filter((c) => c.channel === "threads" && (c.status === "reauth_required" || (c.status === "connected" && c.expired)))
    : [];

  const metrics = [
    { label: "원고", value: metricValue(contents, () => contentRows.length), detail: "최근 원고 최대 50건 기준", href: routes.library },
    { label: "예약 작업", value: metricValue(jobs, () => jobRows.filter((job) => job.status === "scheduled" && job.mode === "live").length), detail: "실제 게시 예약", href: routes.jobs },
    { label: "게시 확인", value: metricValue(jobs, () => jobRows.filter((job) => job.status === "published").length), detail: "게시 결과가 확인된 작업", href: routes.jobs },
    { label: "조치 필요", value: metricValue(jobs, () => attentionJobs.length), detail: "실패·결과 불명·증거 대기 포함", href: routes.jobs },
  ];

  return (
    <ConsoleShell
      section="overview"
      isRoot
      title="대시보드"
      description="콘텐츠와 채널별 현재 상태를 한눈에 봅니다."
      // C안 얇은 사진 띠(주인님 12-06 "C안으로 진행해"·"얇은 띠 다시 넣기"). 띠가 h1·설명을 맡는다.
      band={{ kicker: "콘텐츠 배포", photo: "adminRoadWide", position: "65% 40%", lead: "콘텐츠와 채널별 현재 상태를 한눈에 봅니다." }}
      actions={canWrite ? <Link className="ds-button ds-button--primary" href={routes.newContent}>새 원고 작성</Link> : undefined}
      gateNotice={<p className={styles.state}>예약 자동 게시는 준비 중입니다. 네이버 블로그는 확장 입력 후 직접 발행할 수 있습니다.</p>}
    >
      <section aria-labelledby="dash-summary">
        <div className={styles.sectionHead}>
          <h2 id="dash-summary">전체 현황</h2>
          <span>최근 게시 작업 최대 100건 기준</span>
        </div>
        <div className={styles.metrics}>
          {metrics.map((metric) => (
            <article key={metric.label} className={`dc-card ${styles.metric}`} data-tone={metric.value.tone}>
              <Link href={metric.href}>{metric.label}</Link>
              <strong className={metric.value.tone === "value" ? undefined : styles.metricWord}>{metric.value.text}</strong>
              <small>
                {metric.value.tone === "waiting" ? (
                  <>원고 저장 연결 후 집계합니다. <Link href={routes.connections}><DotText text="API 등록·플랫폼 연동" /></Link></>
                ) : metric.value.tone === "error" ? (
                  <>잠시 후 다시 불러와 주세요. <a href="/admin/distribution">다시 불러오기</a></>
                ) : (
                  <DotText text={metric.detail} />
                )}
              </small>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="dash-channels" className="dc-block">
        <div className={styles.sectionHead}>
          <h2 id="dash-channels">채널 연결 상태</h2>
          <Link href={routes.connections}><DotText text="API 등록·플랫폼 연동" /></Link>
        </div>
        <div className={styles.cards}>
          {cards.map((card) => (
            <article key={card.channel} className="dc-card" aria-labelledby={`dash-ch-${card.channel}`}>
              <h3 id={`dash-ch-${card.channel}`}>{CHANNEL_NAME[card.channel]}</h3>
              <dl className="dc-facts">
                <dt>연결</dt>
                <FactValue fact={card.connection} />
                <dt>자동화</dt>
                <FactValue fact={card.automation} />
                <dt>마지막 확인</dt>
                <FactValue fact={card.lastChecked} />
              </dl>
              <Link href={card.ready ? card.href : card.setupHref}>{card.ready ? `${card.menu} 열기` : "필요한 연결 등록하기"}</Link>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="dash-attention" className="dc-block dc-card">
        <h2 id="dash-attention">조치 필요</h2>
        {jobs.status !== "ok" ? (
          <ReadStateNotice status={jobs.status} what="게시 작업" />
        ) : connections.status !== "ok" && connections.status !== "not_ready" ? (
          <p data-tone="error"><span aria-hidden="true" className={styles.mark}>!</span> 연결 상태 조회 실패: 연결 문제는 <Link href={routes.connections}><DotText text="API 등록·플랫폼 연동" /></Link>에서 확인하세요.</p>
        ) : null}
        {jobs.status === "ok" && !attentionJobs.length && !attentionConnections.length ? (
          <p className="ds-muted">지금 조치할 일이 없습니다.</p>
        ) : attentionConnections.length || attentionJobs.length ? (
          <ul className={styles.rows}>
            {attentionConnections.map((c) => (
              <li key={c.id}>
                <Link href={`${routes.connections}/${c.channel}`}>{CHANNEL_NAME[c.channel]} 계정 연결</Link>
                <span>{c.status === "reauth_required" ? "재인증 필요" : "토큰 만료"}</span>
              </li>
            ))}
            {attentionJobs.slice(0, 5).map((job) => (
              <li key={job.id}>
                <Link href={`${routes.jobs}/${job.id}`}>{titles.get(job.contentId) || `${CHANNEL_NAME[job.channel] ?? "채널 미확인"} 작업`}</Link>
                <span>{CHANNEL_NAME[job.channel] ?? "채널 미확인"}&nbsp;· {jobStatusText(job)}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <div className={`dc-block ${styles.activity}`}>
        <section aria-labelledby="dash-contents" className="dc-card">
          <div className={styles.sectionHead}>
            <h2 id="dash-contents">최근 원고</h2><Link href={routes.library}>보관함 열기</Link>
          </div>
          {contents.status !== "ok" ? <ReadStateNotice status={contents.status} what="원고 목록" /> : !contentRows.length ? (
            <p className="ds-muted">저장한 원고가 없습니다.</p>
          ) : (
            <ul className={styles.rows}>
              {contentRows.slice(0, 5).map((content) => (
                <li key={content.id}><Link href={`${routes.library}/${content.id}`}>{content.title ?? "제목 없음"}</Link></li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="dash-jobs" className="dc-card">
          <div className={styles.sectionHead}>
            <h2 id="dash-jobs">최근 게시 작업</h2><Link href={routes.jobs}>작업 목록 열기</Link>
          </div>
          {jobs.status !== "ok" ? <ReadStateNotice status={jobs.status} what="게시 작업" /> : !recentJobs.length ? (
            <p className="ds-muted">등록된 게시 작업이 없습니다.</p>
          ) : (
            <ul className={styles.rows}>
              {recentJobs.map((job) => {
                const channelName = CHANNEL_NAME[job.channel] ?? "채널 미확인";
                const updatedAt = new Date(job.updatedAt);
                return (
                  <li key={job.id}>
                    <Link href={`${routes.jobs}/${job.id}`}>{titles.get(job.contentId) || `${channelName} 작업`}</Link>
                    <span>{channelName}&nbsp;· {jobStatusText(job)}</span>
                    {Number.isFinite(updatedAt.getTime()) ? <time dateTime={job.updatedAt}>{dateTime.format(updatedAt)} KST</time> : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* 콘텐츠 시작: 글감 수집·주제로 만들기 화면의 유일한 진입점이라 유지한다(사양 밖, 맨 아래). */}
      <section aria-labelledby="dash-start" className="dc-block">
        <div className={styles.sectionHead}><h2 id="dash-start">콘텐츠 시작</h2></div>
        <div className={styles.cards}>
          <article className="dc-card">
            <h3>원고 직접 작성</h3>
            <p>제목과 본문을 입력하고 채널별 초안을 만듭니다.</p>
            {canWrite ? <Link className="ds-button ds-button--secondary" href={routes.newContent}>새 원고 작성</Link> : <p className="ds-muted">원고 저장 연결을 확인해 주세요.</p>}
          </article>
          <article className="dc-card">
            <h3>글감 수집</h3>
            <p>메모나 출처 링크로 글감 후보를 모으고, 고른 후보를 원고로 전환합니다.</p>
            <Link className="ds-button ds-button--secondary" href={routes.topics}>글감 후보 보기</Link>
          </article>
          <article className="dc-card">
            <h3>주제로 바로 만들기</h3>
            <p>주제만 입력해 제목과 기본 원고를 제안받고, 검토한 뒤 원고로 저장합니다.</p>
            {canWrite ? <Link className="ds-button ds-button--secondary" href={routes.quick}>주제로 시작</Link> : <p className="ds-muted">원고 저장 연결을 확인해 주세요.</p>}
          </article>
        </div>
      </section>
    </ConsoleShell>
  );
}
