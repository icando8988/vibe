import type { Metadata } from "next";
import { prepareUploadAction, saveItemAction } from "../actions";
import { ItemEditor } from "../_view/item-editor";
import { publishGate, SubMain } from "../_view/shell";

/** 새 원문 쓰기. 저장하면 원문 화면(/admin/publish/[id])으로 넘어가 올릴 곳을 고른다. */
export const metadata: Metadata = { title: "새 원문 쓰기", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const TITLE = "새 원문 쓰기";

export default async function NewPublishItemPage() {
  const gate = await publishGate(TITLE, "/admin/publish/new", false);
  if ("page" in gate) return gate.page;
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
