import Link from "next/link";
import { DotText } from "@/components/distribution-console/dot-text";
import { PageMain } from "@/app/_components/page-main";
import { AdminPhotoBand } from "@/components/admin/admin-photo-band";
import { formatKst } from "@/app/admin/distribution/connections/blog-extension/format";
import { StatusNotice } from "@/components/status-notice";
import type { TopicCandidateDto } from "@/server/distribution/topics/types";
import { COLLECT_LIMITS, SOURCE_TYPES, TOPIC_STATUS_TEXT, httpsHref, readinessLines, type CollectNotice, type ThreadsReadiness } from "./threads-automation-model";

/** 서버 getThreadsAutomationStatus() 결과 모양(계약 3절). 서버 모듈이 나오면 그 형식을 그대로 넘긴다. */
export type ThreadsAutomationResult = { status: "ok"; readiness: ThreadsReadiness; recent: readonly TopicCandidateDto[] } | { status: "denied" | "error" };

const MARK = { value: "●", waiting: "○", error: "!", none: "–" } as const;

/**
 * 쓰레드 자동화 첫 단계(T1 글감 수집) 화면. 서버 컴포넌트, 브라우저 스크립트 없음.
 * 순서(키트 '게시글 주제 수집'): 준비 상태 → 수집 양식 → 사용법 → 최근 모은 글감.
 * - 키 입력 칸 없음(키는 API 등록 화면 하나, Claude-master 결정 2).
 * - 수집은 POST 서버 동작. collectAction이 없으면 양식 대신 준비 중 글만 보인다(가짜 단추 없음).
 */
export function ThreadsAutomationView({ result, notice, collectAction, embedded = false }: { result: ThreadsAutomationResult; notice: CollectNotice | null; collectAction?: (formData: FormData) => Promise<void>; embedded?: boolean }) {
  if (result.status !== "ok") {
    const errorContent = (
        <StatusNotice tone="error" title={result.status === "denied" ? "승인된 관리자만 이용할 수 있습니다" : "자동화 상태를 불러오지 못했습니다"}>
          <p>{result.status === "denied" ? "로그인 상태와 관리자 승인을 확인하세요." : "잠시 뒤 다시 불러와 주세요."}</p>
        </StatusNotice>
    );
    return embedded
      ? <div className="ds-main ds-main--keep-all"><div className="ds-container ds-section app-prose"><h1>쓰레드 자동화</h1>{errorContent}</div></div>
      : <PageMain title="쓰레드 자동화" keepAll>{errorContent}</PageMain>;
  }
  const lines = readinessLines(result.readiness);
  const content = (
      <>
      {notice ? (
        <StatusNotice tone={notice.tone} title={notice.title} announce>
          <p>{notice.text}</p>
        </StatusNotice>
      ) : null}
      <p>공개된 웹 페이지나 RSS 주소에서 글감을 모읍니다. 모은 글감은 글감 후보 목록에 들어가고, 원고로 바꾼 뒤 Threads 글로 다듬습니다.</p>

      <h2 id="ta-ready">준비 상태</h2>
      <ul aria-labelledby="ta-ready">
        {lines.map((line) => (
          <li key={line.key} data-tone={line.fact.tone}>
            {line.label}: <span aria-hidden="true">{MARK[line.fact.tone]}</span>
            {line.fact.text}
            {line.fixHref ? (
              <>
                {" "}
                <Link className="ds-text-link" href={line.fixHref}>{line.key === "threadsConnected" ? "계정 연결하기" : "API 등록하기"}</Link>
              </>
            ) : null}
          </li>
        ))}
      </ul>

      <h2 id="ta-collect">글감 수집</h2>
      {collectAction ? (
        <form className="ds-editor-fields" action={collectAction} aria-labelledby="ta-collect">
          <fieldset className="ds-channel-options">
            <legend>가져올 곳</legend>
            {SOURCE_TYPES.map((t, i) => (
              <label key={t.value}>
                {/* Design T1-2: 단추 뒤 글을 span 하나로(flex 칸이 둘로 나뉘면 좁은 폭에서 낱말 중간이 끊김) */}
                <input type="radio" name="sourceType" value={t.value} defaultChecked={i === 0} required />
                <span>
                  {/* 빈칸은 이름 글자 끝에 붙여 한 덩어리로(빈칸만 있는 조각은 Chrome 접근 이름에서 빠질 수 있음) */}
                  {`${t.label} `}
                  <span className="ds-muted">
                    <DotText text={`(${t.help})`} />
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          <label htmlFor="ta-url">주소</label>
          <input id="ta-url" name="sourceUrl" type="url" inputMode="url" autoComplete="off" spellCheck={false} required maxLength={COLLECT_LIMITS.urlMax} pattern="https://.+" aria-describedby="ta-url-help" />
          <p id="ta-url-help" className="ds-muted"><DotText text="https로 시작하는 공개 주소만 됩니다. 내부·사설 주소와 로그인이 필요한 주소는 막습니다." /></p>
          <label htmlFor="ta-count">가져올 개수</label>
          <input id="ta-count" name="count" type="number" inputMode="numeric" min={COLLECT_LIMITS.countMin} max={COLLECT_LIMITS.countMax} defaultValue={COLLECT_LIMITS.countDefault} required aria-describedby="ta-count-help" />
          <p id="ta-count-help" className="ds-muted">1~10건. 이미 모은 출처 주소는 건너뜁니다.</p>
          <label htmlFor="ta-category">카테고리 (선택)</label>
          <input id="ta-category" name="category" maxLength={COLLECT_LIMITS.categoryMax} autoComplete="off" />
          <div className="ds-actions">
            <button className="ds-button ds-button--primary" type="submit">글감 수집</button>
          </div>
        </form>
      ) : (
        <p className="ds-muted">글감 수집은 준비 중입니다.</p>
      )}

      {/* Design T1-3: 펼침 단추 44px(기존 ds-state-examples 규칙) */}
      <details className="ds-state-examples">
        <summary>사용법</summary>
        <ol>
          <li>가져올 곳(웹 페이지 또는 RSS)을 고르고 주소를 넣습니다.</li>
          <li>개수를 정하고 &quot;글감 수집&quot;을 누릅니다. AI 정리가 꺼져 있으면 기사 제목과 링크로 글감을 만듭니다.</li>
          <li>아래 목록에서 쓸 글감을 고르고, 글감 후보 화면에서 원고로 바꿉니다.</li>
        </ol>
      </details>

      <h2 id="ta-recent">최근 모은 글감</h2>
      {result.recent.length ? (
        <ul aria-labelledby="ta-recent">
          {result.recent.map((c) => {
            const href = httpsHref(c.sourceUrl);
            const meta = [TOPIC_STATUS_TEXT[c.status], c.sourceName, c.category, formatKst(c.collectedAt)].filter(Boolean).join("\u00a0· "); // 점 앞은 줄바꿈 없는 빈칸(점이 줄 맨 앞에 오지 않게)
            return (
              <li key={c.id}>
                {href ? (
                  <a className="ds-text-link" href={href} target="_blank" rel="noopener noreferrer">
                    {c.title}
                    <span className="ds-visually-hidden"> (새 창)</span>
                  </a>
                ) : (
                  <strong>{c.title}</strong>
                )}
                <br />
                <small className="ds-muted">{meta}</small>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="ds-muted">아직 모은 글감이 없습니다. 위에서 주소를 넣어 모아 보세요.</p>
      )}
      {/* Design T1-1: 좁은 폭(160~176px)에서 괄호 설명까지 한 링크면 칸 밖으로 넘쳐, 설명은 링크 밖 작은 글로 */}
      <p>
        <Link className="ds-text-link" href="/admin/distribution/topics">글감 후보 전체 보기</Link>
      </p>
      <p className="ds-muted">모은 글감을 고르고 원고로 바꾸는 화면입니다.</p>
      </>
  );
  return embedded
    ? <div className="ds-main ds-main--keep-all"><AdminPhotoBand kicker="쓰레드 자동화" photo="prep" position="50% 60%" lead="공개 주소나 RSS에서 글감을 모읍니다." title="글감 모으기" /><div className="ds-container ds-section app-prose">{content}</div></div>
    : <PageMain title="글감 모으기" keepAll band={{ kicker: "쓰레드 자동화", photo: "prep", position: "50% 60%" }}>{content}</PageMain>;
}
