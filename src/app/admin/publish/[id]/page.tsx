import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StatusNotice } from "@/components/status-notice";
import { signHubImagePreviews } from "@/server/publish-hub/images-service";
import { parseRevisions } from "@/components/common-source/parse";
import type { TargetRevision } from "@/components/common-source/types";
import { getHubSwitches, getItem, getSettings, getTistoryHandoff, listTargetRevisions, overallStatus } from "@/server/publish-hub/service";
import type { HubTargetStatus } from "@/server/publish-hub/transform";
import { prepareUploadAction, saveItemAction } from "../actions";
import { ItemEditor } from "../_view/item-editor";
import { PickPanel, PreviewPanel } from "../_view/item-panels";
import { longWhen, overallBadge, pickRows, PLATFORM_ORDER, switchOpen } from "../_view/labels";
import { DoneNotice, PhBadge, publishGate, readLiveRows, SubMain } from "../_view/shell";
import { TargetRow } from "../_view/target-row";
import { DraftSources, draftSourceQuery } from "../_source/draft-sources";

/**
 * 원문 하나(FRONT-PUBLISH-HUB, Design 시안 item.html): 기본 콘텐츠, 올릴 곳 고르기(스위치 미리 표시), 곳마다 미리보기, 결과판.
 * 시안의 '상태별 줄(설명용)'은 옮기지 않는다(시안 5절).
 */
export const metadata: Metadata = { title: "발행 원문", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PublishItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const gate = await publishGate("원문", `/admin/publish/${id}`, false);
  if ("page" in gate) return gate.page;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const notice = typeof sp.notice === "string" ? sp.notice : undefined;

  const actorId = gate.actorId;
  const [cur, settings, hubSw, live] = await Promise.all([
    getItem({ actorId, itemId: id }),
    getSettings({ actorId }),
    getHubSwitches({ actorId }),
    readLiveRows(),
  ]);
  if (!cur.ok) {
    if (cur.code === "NOT_FOUND" || cur.code === "INVALID_INPUT") notFound();
    return (
      <SubMain title="원문" crumb="원문">
        <StatusNotice tone="error" title="원문을 불러오지 못했습니다"><p>{cur.message}</p></StatusNotice>
      </SubMain>
    );
  }
  const { item, targets } = cur.data;
  const s = settings.ok ? settings.data : null;
  const open = switchOpen(hubSw.ok ? hubSw.data : null, live);
  const tistory = targets.find((target) => target.platform === "tistory" && target.status === "needs_human");
  // 원문과 이어진 초안만 이전 초안 목록을 읽는다(목록을 못 읽으면 되돌리기 칸만 빠지고 화면은 그대로)
  const linked = targets.filter((t) => t.sourceVersion !== null);
  const [signed, tistoryHandoff, revLists] = await Promise.all([
    item.images.length ? signHubImagePreviews({ actorId, paths: item.images.map((i) => i.path) }) : null,
    tistory ? getTistoryHandoff({ actorId, targetId: tistory.id }) : null,
    Promise.all(linked.map((t) => listTargetRevisions({ actorId, targetId: t.id }))),
  ]);
  const revisions: Record<string, TargetRevision[]> = {};
  linked.forEach((t, i) => {
    const r = revLists[i];
    const p = r && r.ok ? parseRevisions({ ok: true, revisions: r.data.revisions }) : null;
    if (p && p.ok) revisions[t.id] = p.value;
  });
  const urls: (string | null)[] = signed && signed.ok ? signed.data : item.images.map(() => null);
  const overall = overallStatus(targets.map((t) => t.status as HubTargetStatus));
  const sorted = PLATFORM_ORDER.flatMap((p) => targets.filter((t) => t.platform === p));

  return (
    <SubMain title={item.title || "(제목 없음)"} crumb="원문">
      <DoneNotice code={notice} />
      <p><PhBadge badge={overallBadge(overall)} /> {longWhen(item.updatedAt)} 고침 · 판 {item.version}</p>
      <div className="ds-ph-edit">
        <div className="ds-ph-edit-grid">
          <section aria-labelledby="src-title">
            <h2 id="src-title" className="ds-ph-h2">기본 콘텐츠</h2>
            <ItemEditor
              value={{
                itemId: item.id,
                version: item.version,
                title: item.title,
                summary: item.summary,
                bodyHtml: item.bodyHtml,
                tags: item.tags.join(", "),
                linkUrl: item.linkUrl ?? "",
                images: item.images.map((im, i) => ({ ...im, url: urls[i] ?? null })),
                coverIndex: item.coverIndex,
              }}
              save={saveItemAction}
              prepareUpload={prepareUploadAction}
            />
          </section>
          <PickPanel itemId={item.id} rows={pickRows(targets, open, s)} />
        </div>
      </div>
      <PreviewPanel item={item} targets={targets} />
      <DraftSources source={{ id: item.id, title: item.title, archived: item.archivedAt !== null }} targets={targets} revisions={revisions} query={draftSourceQuery(sp)} />
      <section className="ds-ph-section" aria-labelledby="res-title">
        <h2 id="res-title">결과</h2>
        <p>한 곳씩 따로 처리한 결과입니다. 새로 고치면 최신 상태가 나옵니다.</p>
        {sorted.length ? (
          <ul className="ds-ph-targets">
            {sorted.map((t) => <TargetRow key={t.id} t={t} itemId={item.id} wpDraft={s?.wpPostStatus !== "publish"} canPrepareHandoff={item.createdBy === actorId && item.archivedAt === null && open.tistory === true} handoff={t.id === tistory?.id ? tistoryHandoff : null} />)}
          </ul>
        ) : (
          <p className="ds-muted">아직 발행한 곳이 없습니다.</p>
        )}
      </section>
    </SubMain>
  );
}
