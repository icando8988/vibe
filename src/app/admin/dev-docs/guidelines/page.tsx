import type { Metadata } from "next";
import Link from "next/link";
import { proposalAction } from "../actions";
import styles from "@/components/dev-docs/dev-docs.module.css";
import { Hidden } from "@/components/dev-docs/forms";
import { SafeMarkdown } from "@/components/dev-docs/safe-markdown";
import { DevDocsShell, DEV_DOCS_BASE, EmptyList, SourceError } from "@/components/dev-docs/shell";
import { RequestTable, roleLabel } from "@/components/dev-docs/views";
import { GUIDE_LEVEL_LABEL, GUIDE_LEVELS, loadGuideIndex, needsCompletion, readGuideDoc } from "@/server/dev-docs/guidelines";
import { loadDevDocs, type SearchParams } from "../_load";

export const metadata: Metadata = { title: "지침 관리" };
export const dynamic = "force-dynamic";

const BASE = `${DEV_DOCS_BASE}/guidelines`;
const guideHref = (doc: string, edit = false) => `${BASE}?${new URLSearchParams(edit ? { doc, edit: "1" } : { doc })}`;

export default async function GuidelinesPage({ searchParams }: { searchParams: SearchParams }) {
  const r = await loadDevDocs(searchParams, "guidelines", "지침 관리");
  if ("page" in r) return r.page;
  const { project, requests, sp, local, flash } = r.data;
  const idx = loadGuideIndex();
  const shell = (children: React.ReactNode, title = "지침 관리") => (
    <DevDocsShell
      tab="guidelines"
      title={title}
      projectName={project.name}
      local={local}
      flash={flash}
      crumbs={title === "지침 관리" ? [] : [{ href: BASE, label: "지침 관리" }, { label: title }]}
      description="공통 → 분야 → 프로그램 → 역할 순으로 지침을 찾고, 원문(파일 경로·버전)과 수정안·변경 이력을 함께 봅니다."
    >
      {children}
    </DevDocsShell>
  );
  if (!idx.ok) return shell(<SourceError message={idx.error} />);
  const q = sp.q?.trim().toLowerCase() ?? "";
  const entries = idx.index.entries.filter((e) => !q || e.title.toLowerCase().includes(q) || e.path.toLowerCase().includes(q) || e.owner.toLowerCase().includes(q));
  const entry = sp.doc ? idx.index.entries.find((e) => e.id === sp.doc) : undefined;

  if (sp.doc && !entry) return shell(<p>색인에 없는 문서입니다.</p>, "문서를 찾을 수 없습니다");
  if (entry) {
    const doc = readGuideDoc(entry.path);
    const proposals = requests.filter((x) => x.type === "doc_proposal" && x.proposal?.docId === entry.id);
    return shell(
      <>
        <dl className={styles.dl}>
          <dt>구분</dt>
          <dd>{GUIDE_LEVEL_LABEL[entry.level]}</dd>
          <dt>파일 경로</dt>
          <dd className={styles.id}>{entry.path}</dd>
          <dt>원문 버전</dt>
          <dd className={styles.id}>{doc.ok ? `${doc.hash.slice(0, 16)} · ${doc.bytes} bytes` : "—"}</dd>
          <dt>담당 역할·적용 범위</dt>
          <dd>
            {entry.owner ? roleLabel(project, entry.owner) : "—"} · {entry.scope || "—"}
            {needsCompletion(entry) ? <strong> · 보강 필요</strong> : null}
          </dd>
        </dl>
        {!doc.ok ? (
          <SourceError message={doc.error} />
        ) : (
          <>
            {sp.edit !== "1" ? (
              <section className={styles.section} aria-labelledby="gd-raw">
                <h2 id="gd-raw">원문</h2>
                <Link className={styles.btn} href={guideHref(entry.id, true)}>내용 수정</Link>
                <SafeMarkdown text={doc.text} />
              </section>
            ) : (
            <section className={styles.section} aria-labelledby="gd-prop">
              <h2 id="gd-prop">지침 내용 수정</h2>
              <p className={styles.muted}>
                저장하면 현재 원문 버전({doc.hash.slice(0, 12)})을 기준으로 수정안이 등록됩니다. 담당 세션이 반영할 때 원문이 바뀌었으면 덮어쓰지 않고 「충돌」로 남습니다.
              </p>
              <form action={proposalAction} className={styles.form}>
                <Hidden project={project} back={guideHref(entry.id, true)} />
                <input type="hidden" name="docId" value={entry.id} />
                <input type="hidden" name="baseHash" value={doc.hash} />
                <label>
                  제목
                  <input name="title" defaultValue={`지침 수정안: ${entry.title}`} />
                </label>
                <label>
                  반영 담당 역할
                  <select name="targetRole" defaultValue={entry.owner || "CX-MASTER-01"}>
                    {project.roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  수정한 원문
                  <textarea name="proposedText" defaultValue={doc.text} rows={18} required />
                </label>
                <label>
                  변경 메모(바꾼 줄과 이유)
                  <textarea name="memo" />
                </label>
                <button className={styles.btn} type="submit">
                  수정안 저장 및 CLI에 전달
                </button>
                <Link className="ds-text-link" href={guideHref(entry.id)}>취소하고 원문 보기</Link>
              </form>
            </section>
            )}
          </>
        )}
        <section className={styles.section} aria-labelledby="gd-hist">
          <h2 id="gd-hist">이 문서의 수정안·변경 이력 {proposals.length}건</h2>
          {proposals.length === 0 ? <EmptyList what="수정안" /> : <RequestTable project={project} requests={proposals} />}
        </section>
      </>,
      entry.title,
    );
  }

  return shell(
    <>
      <form className={styles.filters} method="get" action={BASE} aria-label="지침 검색">
        <label>
          검색(제목·경로·담당)
          <input type="search" name="q" defaultValue={sp.q ?? ""} />
        </label>
        <button className={styles.btn} type="submit">
          검색
        </button>
      </form>
      {idx.problems.length ? (
        <p className={styles.muted}>색인에서 제외한 항목 {idx.problems.length}건: {idx.problems.join(" / ")}</p>
      ) : null}
      {entries.length === 0 ? (
        <EmptyList what="지침" />
      ) : (
        <div className={styles.tree}>
          {GUIDE_LEVELS.map((lv) => {
            const list = entries.filter((e) => e.level === lv);
            if (!list.length) return null;
            return (
              <section key={lv} aria-label={GUIDE_LEVEL_LABEL[lv]}>
                <h3>{GUIDE_LEVEL_LABEL[lv]}</h3>
                <ul>
                  {list.map((e) => (
                    <li key={e.id}>
                      <Link className="ds-text-link" href={guideHref(e.id)}>
                        {e.title}
                      </Link>{" "}
                      <span className={styles.muted}>
                        {e.path} · {e.owner ? roleLabel(project, e.owner) : "담당 없음"}
                      </span>
                      {needsCompletion(e) ? <strong> · 보강 필요</strong> : null}
                      {" · "}<Link className="ds-text-link" href={guideHref(e.id, true)} aria-label={`${e.title} 수정`}>수정</Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </>,
  );
}
