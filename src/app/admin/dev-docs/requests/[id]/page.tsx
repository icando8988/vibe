import type { Metadata } from "next";
import Link from "next/link";
import styles from "@/components/dev-docs/dev-docs.module.css";
import { ProcessRequestForms } from "@/components/dev-docs/forms";
import { DevDocsShell, DEV_DOCS_BASE, SourceError } from "@/components/dev-docs/shell";
import { fmt, RequestStatusChip, roleLabel, taskHref } from "@/components/dev-docs/views";
import { readGuideDoc } from "@/server/dev-docs/guidelines";
import { DevDocsError, REQUEST_TYPE_LABEL, type DevEvent } from "@/server/dev-docs/model";
import { loadDevDocs, type SearchParams } from "../../_load";

export const metadata: Metadata = { title: "요청 상세" };
export const dynamic = "force-dynamic";

export default async function RequestDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id: raw } = await params;
  const id = decodeURIComponent(raw);
  const r = await loadDevDocs(searchParams, "requests", "요청 상세");
  if ("page" in r) return r.page;
  const { project, requests, store, local, flash } = r.data;
  const req = requests.find((x) => x.id === id);
  const back = `${DEV_DOCS_BASE}/requests/${encodeURIComponent(id)}`;
  const crumbs = [{ href: `${DEV_DOCS_BASE}/requests`, label: "관리자 실행요청" }, { label: id }];
  if (!req) {
    // 다른 프로젝트 요청 ID도 같은 응답(존재 여부를 알리지 않음)
    return (
      <DevDocsShell tab="requests" title="요청을 찾을 수 없습니다" projectName={project.name} local={local} crumbs={crumbs}>
        <p>이 프로젝트에 해당 요청이 없습니다.</p>
        <Link className="ds-text-link" href={`${DEV_DOCS_BASE}/requests`}>
          요청 목록으로
        </Link>
      </DevDocsShell>
    );
  }
  let events: DevEvent[] = [];
  let eventsError = "";
  try {
    events = await store.listEvents(project.id, "request", req.id);
  } catch (e) {
    eventsError = e instanceof DevDocsError ? e.message : "처리 기록을 불러오지 못했습니다.";
  }
  const current = req.proposal ? readGuideDoc(req.proposal.path) : null;
  const changedSinceBase = req.proposal && current?.ok ? current.hash !== req.proposal.baseHash : null;
  return (
    <DevDocsShell tab="requests" title={req.title} projectName={project.name} local={local} flash={flash} crumbs={crumbs}>
      <dl className={styles.dl}>
        <dt>요청 ID</dt>
        <dd className={styles.id}>{req.id}</dd>
        <dt>유형</dt>
        <dd>{REQUEST_TYPE_LABEL[req.type]}</dd>
        <dt>상태</dt>
        <dd>
          <RequestStatusChip status={req.status} />
          {req.decision ? ` · 결정: ${req.decision === "approved" ? "승인" : "반려"}` : ""}
        </dd>
        <dt>연결 작업</dt>
        <dd>
          {req.taskId ? (
            <Link className="ds-text-link" href={taskHref(req.taskId)}>
              {req.taskId}
            </Link>
          ) : (
            "—"
          )}
        </dd>
        <dt>요청자 → 대상</dt>
        <dd>
          {roleLabel(project, req.requester)} → {roleLabel(project, req.targetRole)}
        </dd>
        <dt>실행 범위</dt>
        <dd>{req.scope || "—"}</dd>
        <dt>내용</dt>
        <dd className={styles.pre}>{req.body || "—"}</dd>
        <dt>다음 확인 조건</dt>
        <dd>{req.nextCheck || "—"}</dd>
        <dt>처리자·시각</dt>
        <dd>
          {req.handler || "—"} · {fmt(req.handledAt)}
        </dd>
        <dt>결과 근거</dt>
        <dd>{req.resultEvidence || "—"}</dd>
        <dt>등록·갱신</dt>
        <dd>
          {fmt(req.createdAt)} · {fmt(req.updatedAt)} · 버전 {req.version}
        </dd>
      </dl>

      {req.proposal ? (
        <section className={styles.section} aria-labelledby="rq-prop">
          <h2 id="rq-prop">수정안</h2>
          <dl className={styles.dl}>
            <dt>원문</dt>
            <dd>
              <Link className="ds-text-link" href={`${DEV_DOCS_BASE}/guidelines?doc=${encodeURIComponent(req.proposal.docId)}`}>
                {req.proposal.path}
              </Link>
            </dd>
            <dt>기준 버전</dt>
            <dd className={styles.id}>{req.proposal.baseHash.slice(0, 16)}</dd>
            <dt>현재 원문</dt>
            <dd>
              {current?.ok ? (
                <>
                  <span className={styles.id}>{current.hash.slice(0, 16)}</span>{" "}
                  {changedSinceBase ? (
                    <strong>· 기준 이후 원문이 바뀌었습니다(반영 시 충돌로 처리, 덮어쓰지 않음)</strong>
                  ) : (
                    "· 기준과 같음"
                  )}
                </>
              ) : (
                <span>원문에 접근할 수 없습니다{current && !current.ok ? `: ${current.error}` : ""}</span>
              )}
            </dd>
            <dt>메모</dt>
            <dd>{req.proposal.memo || "—"}</dd>
          </dl>
          <details>
            <summary>수정안 전문 보기</summary>
            <pre className={styles.pre}>{req.proposal.proposedText}</pre>
          </details>
        </section>
      ) : null}

      <ProcessRequestForms project={project} req={req} back={back} />

      <section className={styles.section} aria-labelledby="rq-hist">
        <h2 id="rq-hist">처리 기록</h2>
        {eventsError ? (
          <SourceError message={eventsError} />
        ) : (
          <ol className={styles.history}>
            {events.map((e) => (
              <li key={e.id}>
                {fmt(e.at)} · {e.actor} · {e.action}
                {e.from || e.to ? ` (${e.from ?? "—"} → ${e.to ?? "—"})` : ""}
                {e.note ? ` · ${e.note}` : ""}
              </li>
            ))}
          </ol>
        )}
      </section>
    </DevDocsShell>
  );
}
