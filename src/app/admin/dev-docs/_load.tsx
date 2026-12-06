import "server-only";
import type { ReactElement } from "react";
import { DevDocsDenied, DevDocsShell, NoProject, SourceError } from "@/components/dev-docs/shell";
import { getDevDocsAccess } from "@/server/dev-docs/access";
import { DevDocsError, visibleTasks, type DevRequest, type DevTab, type Project, type Task } from "@/server/dev-docs/model";
import type { DevDocsStore } from "@/server/dev-docs/store";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;
export type Sp = Record<string, string | undefined>;

export function flat(sp: Record<string, string | string[] | undefined>): Sp {
  const out: Sp = {};
  for (const [k, v] of Object.entries(sp)) out[k] = Array.isArray(v) ? v[0] : v;
  return out;
}

export type Loaded = {
  project: Project;
  store: DevDocsStore;
  actor: string;
  local: boolean;
  /** 전체 작업(상세 화면·선행 작업 판정용). 옛 작업 포함 */
  tasks: Task[];
  /** 목록·숫자에 보일 작업(DEV_TASKS_VISIBLE_FROM 이후 만든 것만, 2026-12-06 주인님 결정) */
  listed: Task[];
  /** 목록에서 숨긴 옛 작업 수(기록은 남아 있음) */
  hiddenCount: number;
  requests: DevRequest[];
  sp: Sp;
  flash: { ok?: string; err?: string };
};

/**
 * 모든 개발 문서 관리 페이지의 첫 줄. 접근 판정(관리자+구성원) → 원본 읽기.
 * 거부·미등록·원본 오류는 각각 다른 화면을 돌려준다(빈 목록과 구분).
 */
export async function loadDevDocs(searchParams: SearchParams, tab: DevTab, title: string): Promise<{ page: ReactElement } | { data: Loaded }> {
  const sp = flat(await searchParams);
  const access = await getDevDocsAccess(sp.project ?? null);
  if (access.kind === "denied") return { page: <DevDocsDenied reason={access.reason} /> };
  const shell = (child: ReactElement, projectName?: string) => (
    <DevDocsShell tab={tab} title={title} projectName={projectName} local={access.local}>
      {child}
    </DevDocsShell>
  );
  if (access.kind === "no_project") return { page: shell(<NoProject />) };
  if (access.kind === "source_error") return { page: shell(<SourceError message={access.message} />) };
  const store = access.store!;
  try {
    const [tasks, requests] = await Promise.all([store.listTasks(access.project.id), store.listRequests(access.project.id)]);
    const listed = visibleTasks(tasks);
    return {
      data: {
        project: access.project,
        store,
        actor: access.actor,
        local: access.local,
        tasks,
        listed,
        hiddenCount: tasks.length - listed.length,
        requests,
        sp,
        flash: { ok: sp.ok, err: sp.err },
      },
    };
  } catch (e) {
    const msg = e instanceof DevDocsError ? e.message : "작업 원본을 불러오지 못했습니다.";
    return { page: shell(<SourceError message={msg} />, access.project.name) };
  }
}
