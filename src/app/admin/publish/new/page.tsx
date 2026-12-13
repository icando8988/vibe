import type { Metadata } from "next";
import { CHANNEL_LABEL, requestKeyFor } from "@/components/common-source/labels";
import { parseSourceList } from "@/components/common-source/parse";
import type { SourceImage } from "@/components/common-source/image-pick";
import { signHubImagePreviews } from "@/server/publish-hub/images-service";
import { getSource, listSources } from "@/server/publish-hub/service";
import { prepareUploadAction, saveItemAction } from "../actions";
import { createKitPostAction, sourcePickAction } from "../source-actions";
import { failToSourceError, isHubPickChannel, isKitChannel, kitPostsFor, parsePickQuery } from "../_source/form";
import { HubDraftConfirmView, PickImagesView, PickSourceView } from "../_source/pick-view";
import { ItemEditor } from "../_view/item-editor";
import { importLibraryDocument } from "../_source/library-actions";
import { publishGate, SubMain } from "../_view/shell";

/**
 * 새 원문 쓰기. 저장하면 원문 화면(/admin/publish/[id])으로 넘어가 올릴 곳을 고른다.
 * ?channel=threads|instagram|naver_blog|tistory|wordpress 이면 '새 원문 / 기존 원문 사용' 고르기(공통 원문),
 * 키트 채널에서 원문을 고르면(&source=) 사진 고르기 단계.
 * 티스토리·워드프레스: &start=new는 채널을 단 새 원문 쓰기(저장하면 그 채널 초안 만들기 확인으로), &source=는 초안 만들기 확인(단추로만 만듦).
 */
export const metadata: Metadata = { title: "새 원문 쓰기", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const TITLE = "새 원문 쓰기";
const PAGE_SIZE = 20;

export default async function NewPublishItemPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const gate = await publishGate(TITLE, "/admin/publish/new", false);
  if ("page" in gate) return gate.page;
  const pick = parsePickQuery(await searchParams);
  if (!pick) {
    return (
      <SubMain title={TITLE} crumb="새 원문">
        <section aria-labelledby="src-title">
          <h2 id="src-title" className="ds-ph-h2">기본 콘텐츠</h2>
          <ItemEditor
            value={{ itemId: null, version: null, title: "", summary: "", bodyHtml: "", tags: "", linkUrl: "", images: [], coverIndex: null }}
            save={saveItemAction}
            prepareUpload={prepareUploadAction}
          />
        </section>
      </SubMain>
    );
  }
  const ch = CHANNEL_LABEL[pick.channel];
  const actorId = gate.actorId;

  // 티스토리·워드프레스 + 새 원문: 채널을 단 원문 쓰기. 저장 서버 동작이 채널을 허용 목록으로 다시 확인해 초안 만들기 확인으로 보낸다
  if (pick.start && isHubPickChannel(pick.channel)) {
    const title = `${ch} 새 원문 쓰기`;
    return (
      <SubMain title={title} crumb={title}>
        <section aria-labelledby="src-title">
          <h2 id="src-title" className="ds-ph-h2">기본 콘텐츠</h2>
          <p>{`공통 원문으로 저장합니다. 저장하면 이 원문으로 ${ch} 초안을 만들지 확인하는 화면으로 이어집니다. 자동으로 올리지 않습니다.`}</p>
          <ItemEditor
            value={{ itemId: null, version: null, title: "", summary: "", bodyHtml: "", tags: "", linkUrl: "", images: [], coverIndex: null }}
            save={saveItemAction}
            prepareUpload={prepareUploadAction}
            importDocument={importLibraryDocument}
            channel={pick.channel}
          />
        </section>
      </SubMain>
    );
  }

  // 티스토리·워드프레스 + 고른 원문: 초안 만들기 확인
  if (pick.source && pick.channel === "tistory") {
    const title = `${ch} 초안 만들기`;
    const src = await getSource({ actorId, itemId: pick.source });
    const content = src.ok ? ((src.data.content ?? {}) as Record<string, unknown>) : {};
    const item = src.ok ? ((src.data.item ?? {}) as Record<string, unknown>) : {};
    return (
      <SubMain title={title} crumb={title}>
        <HubDraftConfirmView
          channel={pick.channel}
          source={src.ok ? { id: pick.source, title: typeof content.title === "string" ? content.title : "", version: typeof content.version === "number" ? content.version : 0, archived: item.archived === true } : null}
          error={pick.error ?? (src.ok ? null : failToSourceError(src))}
          action={sourcePickAction}
        />
      </SubMain>
    );
  }

  // 키트 채널 + 고른 원문 → 사진 고르기
  if (pick.source && isKitChannel(pick.channel)) {
    const title = `${ch} 키트 글 만들기`;
    const src = await getSource({ actorId, itemId: pick.source });
    if (!src.ok) {
      return (
        <SubMain title={title} crumb={title}>
          <PickSourceView channel={pick.channel} sources={[]} kitPosts={{}} query="" nextCursor={null} error={failToSourceError(src)} action={sourcePickAction} />
        </SubMain>
      );
    }
    const item = (src.data.item ?? {}) as Record<string, unknown>;
    const content = (src.data.content ?? {}) as Record<string, unknown>;
    const paths = (Array.isArray(content.images) ? content.images : []).flatMap((x) => (x && typeof x === "object" && typeof (x as { path?: unknown }).path === "string" ? [(x as { path: string }).path] : []));
    const signed = paths.length > 0 ? await signHubImagePreviews({ actorId, paths }) : null;
    const urls: (string | null)[] = signed && signed.ok ? signed.data : paths.map(() => null);
    const images: SourceImage[] = paths.map((path, i) => ({ path, url: urls[i] ?? "" }));
    const version = typeof content.version === "number" ? content.version : 0;
    return (
      <SubMain title={title} crumb={title}>
        <PickImagesView
          channel={pick.channel}
          source={{ id: pick.source, title: typeof content.title === "string" ? content.title : "", version, archived: item.archived === true }}
          images={images}
          requestKey={requestKeyFor(pick.rk, pick.error)}
          error={pick.error}
          action={createKitPostAction}
        />
      </SubMain>
    );
  }

  // 원문 고르기
  const title = `${ch} 글 시작하기`;
  const listed = await listSources({ actorId, limit: PAGE_SIZE, query: pick.q || undefined, cursor: pick.cursor ?? undefined });
  const parsed = listed.ok ? parseSourceList({ ok: true, ...listed.data }) : null;
  const error = pick.error ?? (!listed.ok ? failToSourceError(listed) : parsed && !parsed.ok ? parsed.error : null);
  return (
    <SubMain title={title} crumb={title}>
      <PickSourceView
        channel={pick.channel}
        sources={parsed && parsed.ok ? parsed.value.sources : []}
        kitPosts={listed.ok ? kitPostsFor(listed.data, pick.channel) : {}}
        query={pick.q}
        nextCursor={parsed && parsed.ok ? parsed.value.nextCursor : null}
        error={error}
        action={sourcePickAction}
      />
    </SubMain>
  );
}
