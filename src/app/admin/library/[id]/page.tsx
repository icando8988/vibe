import type { Metadata } from "next";
import Link from "next/link";
import { PageMain } from "../../../_components/page-main";
import { StatusNotice } from "@/components/status-notice";
import { libraryGate } from "@/components/library/gate";
import { LibraryDetailForm, LibraryTrashButton } from "@/components/library/detail-form";
import { KIND_LABEL, KIND_MARK, REF_KIND_OPTIONS, daysLeft, formatBytes, formatDateTime } from "@/components/library/format";
import { TrashActions } from "@/components/library/trash-actions";
import { LIBRARY_ERROR_TEXT } from "@/server/library/core";
import { getLibraryItem } from "@/server/library/service";

export const metadata: Metadata = { title: "자료 — 자료실", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** 자료 상세(띠 없음). 미리보기는 jpg·png·webp 원본 서명 주소만, 나머지는 기호+형식. */
export default async function LibraryItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await libraryGate("자료", `/admin/library/${encodeURIComponent(id)}`, false);
  if (gate) return gate;

  const res = await getLibraryItem(id);
  if (!res.ok) {
    return (
      <PageMain title="자료를 찾지 못했습니다" adminWords>
        <StatusNotice tone="warning" title={LIBRARY_ERROR_TEXT[res.code]}>
          <Link className="ds-text-link" href="/admin/library">자료실로 돌아가기</Link>
        </StatusNotice>
      </PageMain>
    );
  }
  const { item, previewUrl } = res;
  const where = item.section === "reference" ? ["레퍼런스", REF_KIND_OPTIONS.find((k) => k.key === item.refKind)?.label].filter(Boolean) : ["일반"];

  return (
    <PageMain title={item.title} adminWords>
      <p className="ds-lib-crumb">
        <Link className="ds-text-link" href="/admin/library">자료실</Link>
        {item.deletedAt ? <> <span aria-hidden="true">›</span> 휴지통</> : where.map((w) => <span key={w}> <span aria-hidden="true">›</span> {w}</span>)}
      </p>
      {item.deletedAt && item.purgeAt ? (
        <StatusNotice tone="warning" title={`휴지통에 있는 자료입니다 · ${daysLeft(item.purgeAt)}일 뒤 자동 삭제`}>
          <TrashActions id={item.id} title={item.title} afterPurge="/admin/library?tab=trash" />
        </StatusNotice>
      ) : null}
      <div className="ds-lib-detail">
        <figure className="ds-lib-preview">
          {previewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- 10분 서명 주소
            <img src={previewUrl} alt={item.description.trim() || item.title} width={item.width ?? undefined} height={item.height ?? undefined} decoding="async" />
          ) : (
            <span className="ds-lib-preview-icon" aria-hidden="true"><span>{KIND_MARK[item.kind]}</span><strong>{item.ext.toUpperCase()}</strong></span>
          )}
          {previewUrl ? null : <figcaption className="ds-muted">{KIND_LABEL[item.kind]} 파일은 미리보기가 없습니다. 내려받아 열어 주세요.</figcaption>}
        </figure>
        <div className="ds-lib-side">
          <LibraryDetailForm item={item} />
          <h2 className="ds-lib-h2">파일 정보</h2>
          <dl className="ds-lib-facts">
            <dt>원본 파일 이름</dt><dd>{item.originalName}</dd>
            <dt>형식</dt><dd>{item.ext.toUpperCase()} {KIND_LABEL[item.kind]}</dd>
            <dt>크기</dt><dd>{formatBytes(item.byteSize)}</dd>
            {item.width && item.height ? <><dt>가로×세로</dt><dd>{item.width}×{item.height}</dd></> : null}
            <dt>올린 사람</dt><dd>{item.uploadedBy?.name ?? "알 수 없음"}</dd>
            <dt>올린 때</dt><dd>{formatDateTime(item.createdAt)}</dd>
            <dt>고친 때</dt><dd>{formatDateTime(item.updatedAt)}</dd>
          </dl>
          {item.deletedAt ? null : (
            <section className="ds-lib-danger" aria-labelledby="lib-trash-title">
              <h2 id="lib-trash-title" className="ds-lib-h2">휴지통으로 옮기기</h2>
              <p>휴지통에서 30일 동안 되살릴 수 있고, 그 뒤에는 저절로 지워집니다. 휴지통 파일도 사용량에 들어갑니다.</p>
              <LibraryTrashButton id={item.id} title={item.title} />
            </section>
          )}
        </div>
      </div>
    </PageMain>
  );
}
