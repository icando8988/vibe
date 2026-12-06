"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { getLibraryDownloadUrlAction, trashLibraryItemAction, updateLibraryItemAction } from "@/app/admin/library/actions";
import { LIBRARY_ERROR_TEXT, type LibraryItem, type LibraryRefKind, type LibrarySection } from "@/server/library/core";
import { REF_KIND_OPTIONS } from "./format";

/** 상세 고치기(제목 1~120·설명 0~2000·태그 10개×30자·구분·종류) + 내려받기. Backend updateLibraryItemAction 그대로. */
export function LibraryDetailForm({ item }: { item: LibraryItem }) {
  const ids = useId();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [section, setSection] = useState<LibrarySection>(item.section);
  const [refKind, setRefKind] = useState<LibraryRefKind>(item.refKind ?? "trip_photo");
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const trashed = Boolean(item.deletedAt);

  const save = (form: FormData) =>
    start(async () => {
      setNotice(null);
      const tags = String(form.get("tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
      const res = await updateLibraryItemAction({
        id: item.id,
        title: String(form.get("title") ?? "").trim(),
        description: String(form.get("description") ?? ""),
        tags,
        section,
        refKind: section === "reference" ? refKind : null,
      });
      setNotice(res.ok ? { tone: "ok", text: "저장했습니다." } : { tone: "error", text: LIBRARY_ERROR_TEXT[res.code] });
      if (res.ok) router.refresh();
    });

  const download = () =>
    start(async () => {
      setNotice(null);
      const res = await getLibraryDownloadUrlAction({ id: item.id });
      if (res.ok) window.location.assign(res.url);
      else setNotice({ tone: "error", text: LIBRARY_ERROR_TEXT[res.code] });
    });

  return (
    <form className="ds-editor-fields" action={save}>
      <label htmlFor={`${ids}-title`}>제목</label>
      <input id={`${ids}-title`} name="title" defaultValue={item.title} required minLength={1} maxLength={120} disabled={trashed} />
      <label htmlFor={`${ids}-desc`}>설명</label>
      <textarea id={`${ids}-desc`} name="description" defaultValue={item.description} rows={4} maxLength={2000} disabled={trashed} />
      <label htmlFor={`${ids}-tags`}>태그 <span className="ds-muted">(쉼표로 나눔, 10개까지)</span></label>
      <input id={`${ids}-tags`} name="tags" defaultValue={item.tags.join(", ")} disabled={trashed} />
      <fieldset className="ds-lib-seg" disabled={trashed}>
        <legend>구분</legend>
        <label><input type="radio" name="section" checked={section === "general"} onChange={() => setSection("general")} /> 일반</label>
        <label><input type="radio" name="section" checked={section === "reference"} onChange={() => setSection("reference")} /> 레퍼런스</label>
      </fieldset>
      {section === "reference" ? (
        <>
          <label htmlFor={`${ids}-ref`}>레퍼런스 종류</label>
          <select id={`${ids}-ref`} value={refKind} onChange={(e) => setRefKind(e.target.value as LibraryRefKind)} disabled={trashed}>
            {REF_KIND_OPTIONS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
        </>
      ) : null}
      <p className={notice?.tone === "error" ? "ds-lib-error" : "ds-lib-ok"} role="status">{notice?.text ?? ""}</p>
      <div className="ds-actions">
        {trashed ? null : <button className="ds-button ds-button--primary" type="submit" disabled={pending}>저장</button>}
        <button className="ds-button ds-button--secondary" type="button" disabled={pending} onClick={download}>내려받기</button>
      </div>
    </form>
  );
}

/** 휴지통으로 옮기기(30일 되살리기). 옮긴 뒤 휴지통 목록으로. */
export function LibraryTrashButton({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        className="ds-button ds-button--danger"
        type="button"
        disabled={pending}
        aria-label={`${title} 휴지통으로 옮기기`}
        onClick={() => start(async () => {
          setError(null);
          const res = await trashLibraryItemAction({ id });
          if (res.ok) router.push("/admin/library?tab=trash");
          else setError(LIBRARY_ERROR_TEXT[res.code]);
        })}
      >
        휴지통으로
      </button>
      {error ? <p className="ds-lib-error" role="alert">{error}</p> : null}
    </>
  );
}
