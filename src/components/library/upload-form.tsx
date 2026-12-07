"use client";

import Link from "next/link";
import { useId, useRef, useState } from "react";
import { cancelLibraryUploadAction, completeLibraryUploadAction, prepareLibraryUploadsAction, updateLibraryItemAction } from "@/app/admin/library/actions";
import { LIBRARY_ERROR_TEXT, mbText, type LibraryErrorCode, type LibraryItem, type LibraryRefKind, type LibrarySection } from "@/server/library/core";
import { LIBRARY_ALLOWED, LIBRARY_ALLOWED_EXT, LIBRARY_MAX_BATCH, LIBRARY_MAX_BYTES, LIBRARY_MAX_FILES, REF_KIND_OPTIONS, THUMB_EXT, extOf, formatBytes } from "./format";

/** saved: 서버가 실제로 저장한 구분(완료 안내에 그대로 보여 준다) */
type Row = { key: string; file: File; state: "wait" | "up" | "done" | "fail"; progress: number; code?: LibraryErrorCode; saved?: string };

/** 저장된 구분 이름(서버가 돌려준 값 기준) */
export function placementLabel(item: Pick<LibraryItem, "section" | "refKind">): string {
  if (item.section !== "reference") return "일반";
  return `레퍼런스 · ${REF_KIND_OPTIONS.find((k) => k.key === item.refKind)?.label ?? "기타"}`;
}

/** 파일 그대로 서명 주소에 PUT(진행 표시 때문에 fetch 대신 XHR). Backend 계약: Content-Type=받은 값, x-upsert: false */
function put(url: string, body: Blob, contentType: string, onProgress?: (pct: number) => void) {
  return new Promise<boolean>((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.setRequestHeader("x-upsert", "false");
    if (onProgress) xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
    xhr.onerror = () => resolve(false);
    xhr.send(body);
  });
}

/** 긴 변 480px webp(품질 0.8). 못 만들면 null(본파일은 계속 올림). */
async function makeThumb(file: File): Promise<{ blob: Blob | null; width?: number; height?: number }> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.8));
    return { blob: blob && blob.size <= 300 * 1024 ? blob : null, width: bmp.width, height: bmp.height };
  } catch {
    return { blob: null };
  }
}

const STATE_TEXT = { wait: "기다리는 중", done: "✓ 완료" } as const;

export function LibraryUploadForm() {
  const ids = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [section, setSection] = useState<LibrarySection>("general");
  const [refKind, setRefKind] = useState<LibraryRefKind>("trip_photo");
  const [tags, setTags] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  // 올리기가 끝나면 true: 구분·종류·태그·파일 고르기를 잠근다(끝난 뒤 바꾸면 화면과 저장 값이 달라 보이던 결함, 2026-12-07).
  const [finished, setFinished] = useState(false);
  const locked = busy || finished;
  const seq = useRef(0);

  const patch = (key: string, p: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...p } : r)));

  /** 화면에서 먼저 거르기(형식·크기·개수). 최종 판정은 서버. */
  const addFiles = (list: FileList | File[]) => {
    setSummary(null);
    setRows((all) => {
      const next = [...all];
      for (const file of Array.from(list)) {
        const live = next.filter((r) => r.state !== "fail" && r.state !== "done");
        const liveBytes = live.reduce((n, r) => n + r.file.size, 0);
        const code: LibraryErrorCode | undefined = !LIBRARY_ALLOWED_EXT.includes(extOf(file.name))
          ? "unsupported_type"
          : file.size > LIBRARY_MAX_BYTES
            ? "too_large"
            : live.length >= LIBRARY_MAX_FILES
              ? "too_many_files"
              : liveBytes + file.size > LIBRARY_MAX_BATCH
                ? "batch_too_large"
                : undefined;
        next.push({ key: `f${seq.current++}`, file, state: code ? "fail" : "wait", progress: 0, code });
      }
      return next;
    });
  };

  const start = async () => {
    const todo = rows.filter((r) => r.state === "wait");
    if (todo.length === 0) return;
    setBusy(true);
    setSummary(null);
    const prep = await prepareLibraryUploadsAction({ files: todo.map((r) => ({ clientKey: r.key, name: r.file.name, size: r.file.size, section, refKind: section === "reference" ? refKind : undefined })) });
    if (!prep.ok) {
      todo.forEach((r) => patch(r.key, { state: "fail", code: prep.code }));
      setBusy(false);
      setSummary(LIBRARY_ERROR_TEXT[prep.code]);
      return;
    }
    prep.rejected.forEach((x) => patch(x.clientKey, { state: "fail", code: x.code }));
    const tagList = tags.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 10);
    let done = 0;
    for (const up of prep.uploads) {
      const row = todo.find((r) => r.key === up.clientKey);
      if (!row) continue;
      patch(row.key, { state: "up", progress: 0 });
      const ok = await put(up.signedUrl, row.file, up.contentType, (pct) => patch(row.key, { progress: pct }));
      if (!ok) {
        await cancelLibraryUploadAction({ id: up.id });
        patch(row.key, { state: "fail", code: "storage_error" });
        continue;
      }
      let hasThumb = false;
      let size: { width?: number; height?: number } = {};
      if (up.thumb && THUMB_EXT.includes(extOf(row.file.name))) {
        const t = await makeThumb(row.file);
        size = { width: t.width, height: t.height };
        if (t.blob) hasThumb = await put(up.thumb.signedUrl, t.blob, up.thumb.contentType);
      }
      const fin = await completeLibraryUploadAction({ id: up.id, ...size, hasThumb });
      if (!fin.ok) {
        patch(row.key, { state: "fail", code: fin.code });
        continue;
      }
      if (tagList.length > 0) {
        const it = fin.item;
        await updateLibraryItemAction({ id: it.id, title: it.title, description: it.description, tags: tagList, section: it.section, refKind: it.refKind });
      }
      patch(row.key, { state: "done", progress: 100, saved: placementLabel(fin.item) });
      done++;
    }
    setBusy(false);
    setFinished(true);
    setSummary(`${done}개를 올렸습니다.`);
  };

  /** 새로 올리기: 완료 목록을 비우고 처음 상태로(구분·종류는 방금 고른 값 그대로 둔다) */
  const reset = () => {
    setRows([]);
    setSummary(null);
    setFinished(false);
  };

  const waiting = rows.filter((r) => r.state === "wait").length;
  const doneRows = rows.filter((r) => r.state === "done");
  const failRows = rows.filter((r) => r.state === "fail");
  const allowedText = Object.entries(LIBRARY_ALLOWED).map(([k, v]) => `${k} ${v.join("·")}`).join(" · ");

  return (
    <form className="ds-editor-fields ds-lib-upload-form" onSubmit={(e) => { e.preventDefault(); void start(); }}>
      <fieldset className="ds-lib-seg">
        <legend>구분</legend>
        <label><input type="radio" name="section" checked={section === "general"} onChange={() => setSection("general")} disabled={locked} /> 일반</label>
        <label><input type="radio" name="section" checked={section === "reference"} onChange={() => setSection("reference")} disabled={locked} /> 레퍼런스</label>
      </fieldset>
      {section === "reference" ? (
        <>
          <label htmlFor={`${ids}-ref`}>레퍼런스 종류</label>
          <select id={`${ids}-ref`} value={refKind} onChange={(e) => setRefKind(e.target.value as LibraryRefKind)} disabled={locked}>
            {REF_KIND_OPTIONS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
        </>
      ) : null}

      <div
        className={over ? "ds-lib-drop ds-lib-drop--over" : "ds-lib-drop"}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (!locked) addFiles(e.dataTransfer.files); }}
      >
        <p className="ds-lib-drop-main"><span aria-hidden="true">⇪ </span>파일을 여기에 끌어 놓거나</p>
        <label className="ds-button ds-button--secondary ds-lib-pick">
          파일 고르기
          <input ref={inputRef} className="ds-visually-hidden" type="file" multiple disabled={locked} accept={LIBRARY_ALLOWED_EXT.map((x) => `.${x}`).join(",")} onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} aria-describedby={`${ids}-rule`} />
        </label>
        <p id={`${ids}-rule`} className="ds-muted ds-lib-drop-rule">한 번에 {LIBRARY_MAX_FILES}개·합계 {mbText(LIBRARY_MAX_BATCH)}까지, 파일 하나는 {mbText(LIBRARY_MAX_BYTES)}까지(음악·영상도 같음) · {allowedText}</p>
      </div>

      {finished ? (
        <section className="ds-lib-done" aria-labelledby={`${ids}-done`}>
          <h2 id={`${ids}-done`}>{failRows.length === 0 ? `다 올렸습니다(${doneRows.length}개)` : `${doneRows.length}개를 올렸고 ${failRows.length}개는 올리지 못했습니다`}</h2>
          {doneRows.length > 0 ? (
            <ul>
              {doneRows.map((r) => <li key={r.key}>{r.file.name} <span className="ds-muted">→ {r.saved ?? "저장됨"}에 저장</span></li>)}
            </ul>
          ) : null}
          <div className="ds-actions">
            <Link className="ds-button ds-button--primary" href="/admin/library">자료실로 가기</Link>
            <button className="ds-button ds-button--secondary" type="button" onClick={reset}>새로 올리기</button>
          </div>
        </section>
      ) : null}

      {rows.length > 0 && !(finished && failRows.length === 0) ? (
        <>
          <h2 className="ds-lib-h2">{finished ? `올리지 못한 파일 ${failRows.length}개` : `올릴 파일 ${rows.length}개`}</h2>
          <ul className="ds-lib-queue">
            {(finished ? failRows : rows).map((r) => (
              <li key={r.key} className={`ds-lib-q ds-lib-q--${r.state}`}>
                <span className="ds-lib-q-name">{r.file.name}</span>
                <span className="ds-lib-q-size">{formatBytes(r.file.size)}</span>
                {r.state === "fail" ? (
                  <span className="ds-lib-q-state ds-lib-q-state--fail">실패: {LIBRARY_ERROR_TEXT[r.code ?? "storage_error"]}</span>
                ) : (
                  <>
                    <span className="ds-lib-q-state">{r.state === "up" ? `올리는 중 ${r.progress}%` : STATE_TEXT[r.state]}</span>
                    {r.state === "up" ? (
                      <span className="ds-lib-q-bar" role="progressbar" aria-label={`${r.file.name} 올리는 중`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={r.progress}><span style={{ width: `${r.progress}%` }} /></span>
                    ) : (
                      <span className={r.state === "done" ? "ds-lib-q-bar ds-lib-q-bar--done" : "ds-lib-q-bar"} aria-hidden="true"><span style={{ width: r.state === "done" ? "100%" : "0" }} /></span>
                    )}
                  </>
                )}
                <button className="ds-lib-q-x" type="button" disabled={locked || r.state === "up"} onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))} aria-label={`${r.file.name} 목록에서 빼기`}>×</button>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <label htmlFor={`${ids}-tags`}>한꺼번에 붙일 태그 <span className="ds-muted">(쉼표로 나눔, 10개까지)</span></label>
      <input id={`${ids}-tags`} value={tags} onChange={(e) => setTags(e.target.value)} disabled={locked} placeholder="예: 1구간, 알마티" />

      <p className={finished ? "ds-lib-summary ds-visually-hidden" : "ds-lib-summary"} role="status">{summary ?? ""}</p>
      {finished ? null : (
        <div className="ds-actions">
          <button className="ds-button ds-button--primary" type="submit" disabled={busy || waiting === 0}>{busy ? "올리는 중…" : `올리기 시작${waiting ? ` (${waiting}개)` : ""}`}</button>
          <Link className="ds-button ds-button--secondary" href="/admin/library">취소</Link>
        </div>
      )}
    </form>
  );
}
