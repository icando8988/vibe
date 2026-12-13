"use client";
/**
 * 기본 콘텐츠 쓰기(Design 시안 item.html '기본 콘텐츠'). 제목 200·소개 300·본문·태그 30·사진 10·원문 링크.
 * - 사진: 서버가 경로·서명 주소를 정하고(prepareUpload), 브라우저가 그 주소로 파일을 바로 올린다(자료실과 같은 PUT, x-upsert: false).
 *   올린 경로는 원문 저장 때 images로 보낸다. 대표 사진은 하나(굵은 테두리).
 * - 본문은 HTML로 적는다. 서버가 저장할 때 허용 태그만 남긴다(계약 3절).
 */
import { useRef, useState } from "react";
import { LibraryPicker } from "@/components/library/LibraryPicker";
import { HubForm } from "./hub-form";
import type { HubAction, PrepareUpload } from "./form-state";
import type { importLibraryDocument } from "../_source/library-actions";

export type EditorImage = { path: string; alt?: string; url: string | null };
export type EditorValue = { itemId: string | null; version: number | null; title: string; summary: string; bodyHtml: string; tags: string; linkUrl: string; images: EditorImage[]; coverIndex: number | null };

const TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES = 10;

async function put(url: string, file: File): Promise<boolean> {
  try {
    const r = await fetch(url, { method: "PUT", body: file, headers: { "Content-Type": file.type, "x-upsert": "false" } });
    return r.ok;
  } catch {
    return false;
  }
}

/** channel: 채널 입구에서 시작한 새 원문(티스토리·워드프레스)만. 저장 서버 동작이 허용 목록으로 다시 확인한다. */
export function ItemEditor({ value, save, prepareUpload, importDocument, channel }: { value: EditorValue; save: HubAction; prepareUpload: PrepareUpload; importDocument?: typeof importLibraryDocument; channel?: "tistory" | "wordpress" }) {
  const [images, setImages] = useState<EditorImage[]>(value.images);
  const [cover, setCover] = useState<number | null>(value.coverIndex);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const bodyField = useRef<HTMLTextAreaElement>(null);
  const [importing, setImporting] = useState(false);
  const [documentMessage, setDocumentMessage] = useState<{ text: string; error?: boolean } | null>(null);

  async function addDocument(id: string) {
    if (!importDocument || importing) return;
    setImporting(true);
    setDocumentMessage(null);
    try {
      const doc = await importDocument(id);
      if (!doc.ok) {
        setDocumentMessage({ text: doc.message, error: true });
        return;
      }
      const body = bodyField.current;
      if (!body) return;
      body.value = body.value.trim() ? `${body.value}\n\n${doc.bodyHtml}` : doc.bodyHtml;
      const title = titleField.current;
      if (title && !title.value.trim()) title.value = doc.title;
      setDocumentMessage({ text: "문서의 글을 본문에 넣었습니다." });
    } catch {
      setDocumentMessage({ text: "문서를 불러오지 못했습니다. 잠시 뒤 다시 해 주세요.", error: true });
    } finally {
      setImporting(false);
    }
  }

  const onFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setMsg(null);
    const room = MAX_IMAGES - images.length;
    const list = [...files].slice(0, Math.max(0, room));
    if (files.length > room) setMsg(`사진은 ${MAX_IMAGES}장까지입니다. 앞의 ${list.length}장만 올립니다.`);
    setBusy(true);
    const added: EditorImage[] = [];
    for (const f of list) {
      if (!TYPES.includes(f.type)) { setMsg("사진은 JPG·PNG·WEBP·GIF만 올릴 수 있습니다."); continue; }
      if (f.size === 0) { setMsg("내용이 없는 사진은 올릴 수 없습니다."); continue; }
      if (f.size > MAX_BYTES) { setMsg("사진 한 장은 10MB까지입니다."); continue; }
      const prep = await prepareUpload({ contentType: f.type, size: f.size }).catch(() => null);
      if (!prep) { setMsg("사진 올리기를 시작하지 못했습니다. 잠시 뒤 다시 시도해 주세요."); continue; }
      if (!prep.ok) { setMsg(prep.message); continue; }
      if (await put(prep.signedUrl, f)) added.push({ path: prep.path, url: URL.createObjectURL(f) });
      else setMsg("사진을 올리지 못했습니다. 잠시 뒤 다시 해 주세요.");
    }
    if (added.length) {
      setImages((cur) => [...cur, ...added]);
      setCover((c) => (c === null ? images.length : c));
    }
    setBusy(false);
  };

  const remove = (i: number) => {
    setImages((cur) => cur.filter((_, k) => k !== i));
    setCover((c) => (c === null ? null : c === i ? null : c > i ? c - 1 : c));
  };
  const setAlt = (i: number, alt: string) => setImages((cur) => cur.map((im, k) => (k === i ? { ...im, alt } : im)));

  const hidden: Record<string, string> = {
    images: JSON.stringify(images.map((im) => (im.alt ? { path: im.path, alt: im.alt } : { path: im.path }))),
    coverIndex: cover === null ? "" : String(cover),
  };
  if (!value.itemId && channel) hidden.channel = channel;
  if (value.itemId) {
    hidden.itemId = value.itemId;
    hidden.expectedVersion = String(value.version ?? "");
  }

  return (<>
    {importDocument ? (
      <div>
        <LibraryPicker target="doc" theme="light" label="자료실 문서 불러오기" disabled={importing || busy} onPicked={addDocument}
          documentNote="고른 문서의 앞 4,000자를 원문 본문 끝에 추가합니다." />
        {importing ? <p role="status">문서의 글을 불러오는 중입니다…</p> : null}
        {documentMessage ? <p role={documentMessage.error ? "alert" : "status"}>{documentMessage.text}</p> : null}
      </div>
    ) : null}
    <HubForm action={save} hidden={hidden}>
      <label>제목 <span className="ds-pp-hint">(1~200자)</span>
        <input ref={titleField} type="text" name="title" defaultValue={value.title} maxLength={200} required />
      </label>
      <label>짧은 소개 <span className="ds-pp-hint">(300자까지, 인스타 캡션과 쓰레드 글의 바탕)</span>
        <textarea name="summary" defaultValue={value.summary} maxLength={300} />
      </label>
      <label>본문 <span className="ds-pp-hint">(HTML로 적기, 저장할 때 허용 태그만 남김)</span>
        <textarea ref={bodyField} name="bodyHtml" className="ds-ph-editor" defaultValue={value.bodyHtml} required rows={10} />
      </label>
      <label>태그 <span className="ds-pp-hint">(쉼표로 나눔, 30개까지, 각 30자)</span>
        <input type="text" name="tags" defaultValue={value.tags} />
      </label>
      <div>
        <p className="ds-ph-field">사진 <span className="ds-pp-hint">(10장까지, 굵은 테두리가 대표 사진)</span></p>
        {images.length ? (
          <ul className="ds-ph-thumbs">
            {images.map((im, i) => (
              <li key={im.path} className={`ds-ph-thumb${cover === i ? " ds-ph-thumb--cover" : ""}`}>
                {im.url ? <img src={im.url} alt={im.alt ?? ""} /> : <span>사진 {i + 1}</span>}
                <span className="ds-ph-thumb-acts">
                  <button type="button" onClick={() => setCover(i)} aria-pressed={cover === i}>{cover === i ? "대표" : "대표로"}</button>
                  <button type="button" onClick={() => remove(i)}>빼기</button>
                </span>
                <label className="ds-ph-alt">대체 글 {i + 1}
                  <input type="text" value={im.alt ?? ""} maxLength={200} onChange={(e) => setAlt(i, e.target.value)} />
                </label>
              </li>
            ))}
          </ul>
        ) : null}
        {images.length < MAX_IMAGES ? (
          <label className="ds-ph-file">사진 올리기 <span className="ds-pp-hint">(JPG·PNG·WEBP·GIF, 한 장 10MB까지)</span>
            <input type="file" accept={TYPES.join(",")} multiple disabled={busy} onChange={(e) => { void onFiles(e.currentTarget.files); e.currentTarget.value = ""; }} />
          </label>
        ) : null}
        {busy ? <p role="status">사진을 올리는 중입니다…</p> : null}
        {msg ? <p role="alert" className="ds-ph-why">{msg}</p> : null}
      </div>
      <label>원문 링크 <span className="ds-pp-hint">(https만, 비워도 됨)</span>
        <input type="url" name="linkUrl" defaultValue={value.linkUrl} pattern="https://.+" />
      </label>
      <button className="ds-button ds-button--secondary" type="submit" disabled={busy || importing}>{value.itemId ? "원문 저장" : "원문 만들기"}</button>
    </HubForm>
  </>);
}
