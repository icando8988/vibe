"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import type { LibraryKitTarget } from "@/server/library/core";
import styles from "./LibraryPicker.module.css";

type PickItem = { id: string; title: string; ext: string; thumbUrl: string | null; usable: boolean };
type ListBody = { items?: PickItem[]; total?: number; page?: number; pageSize?: number; error?: string };

/**
 * 키트 화면의 「자료실에서 고르기」(묶음 B, 주인님 결정 2026-12-07).
 * 본인 자료실 그림만 보이고, 고르면 서버가 그 키트의 공개 보관함으로 복사해 공개 주소를 onPicked로 넘긴다.
 * 키트는 원래 "올리기 끝"에 받던 것과 같은 주소를 받으므로 키트 안쪽 처리는 그대로.
 * target="doc"(묶음 C): 본인 자료실 문서 목록에서 고르면 복사 없이 onPicked(문서 id, 제목)만 부른다(글자는 문구 서버가 읽음).
 */
export function LibraryPicker({
  target,
  onPicked,
  disabled = false,
  remaining,
  label,
  theme,
  documentNote,
}: {
  target: LibraryKitTarget | "doc";
  /** 그림: (키트 공개 주소) / 문서: (자료 id, 제목) */
  onPicked: (value: string, title: string) => void;
  disabled?: boolean;
  /** 더 넣을 수 있는 장수(0이면 단추를 막음) */
  remaining?: number;
  label?: string;
  /** 색을 직접 정함(없으면 대상으로 판단). 쓰레드 글쓰기의 문서 고르기는 흰 화면이라 light(묶음 C 2단계) */
  theme?: "light" | "dark";
  documentNote?: string;
}) {
  const ids = useId();
  // 어두운 키트(인스타 피드·카드뉴스)는 옆 「무료 사진」 단추(BTN_GHOST)와 같은 색·폭(Design 12-07). 쓰레드는 옆 단추도 흰색, 블로그는 흰 편집기라 기본.
  // 문서 고르기(묶음 C)는 카드뉴스 문구 화면(어두운 키트)에서만 쓰므로 같은 어두운 꾸밈.
  const dark = theme ? theme === "dark" : target === "insta" || target === "cardnews" || target === "doc";
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListBody | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const full = remaining !== undefined && remaining <= 0;
  const doc = target === "doc";
  const heading = doc ? "자료실 문서 고르기" : "자료실에서 고르기";

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const url = `/api/library/pick?target=${target}&page=${page}${query ? `&q=${encodeURIComponent(query)}` : ""}`;
    fetch(url, { cache: "no-store" })
      .then(async (r) => ({ ok: r.ok, body: (await r.json().catch(() => ({}))) as ListBody }))
      .then(({ ok, body }) => {
        if (!alive) return;
        setData(ok ? body : { items: [] });
        setError(ok ? null : body.error ?? "자료실 목록을 불러오지 못했습니다.");
      })
      .catch(() => {
        if (alive) setError("자료실 목록을 불러오지 못했습니다.");
      });
    return () => {
      alive = false;
    };
  }, [open, target, page, query]);

  const show = () => {
    setError(null);
    setOpen(true);
    dialog.current?.showModal();
  };
  const close = () => {
    dialog.current?.close();
  };

  const pick = async (item: PickItem) => {
    if (doc) {
      onPicked(item.id, item.title);
      close();
      return;
    }
    setBusyId(item.id);
    setError(null);
    try {
      const r = await fetch("/api/library/pick", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: item.id, target }) });
      const body = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!r.ok || !body.url) {
        setError(body.error ?? "그림을 가져오지 못했습니다.");
        return;
      }
      onPicked(body.url, item.title);
      close();
    } catch {
      setError("그림을 가져오지 못했습니다.");
    } finally {
      setBusyId(null);
    }
  };

  const items = data?.items ?? [];
  const pages = data?.total && data.pageSize ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <button type="button" className={dark ? `${styles.open} ${styles.openDark}${doc ? "" : ` ${styles.openWide}`}` : styles.open} onClick={show} disabled={disabled || full} aria-haspopup="dialog">
        {label ?? (doc ? "📄 자료실 문서 고르기" : "📚 자료실에서 고르기")}
      </button>
      <dialog ref={dialog} className={dark ? `${styles.dialog} ${styles.dark}` : styles.dialog} aria-labelledby={`${ids}-h`} onClose={() => setOpen(false)}>
        <div className={styles.head}>
          <h2 id={`${ids}-h`}>{heading}</h2>
          <button type="button" className={styles.x} onClick={close} aria-label="닫기">×</button>
        </div>
        <form
          className={styles.search}
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setQuery(q.trim());
          }}
        >
          <label className={styles.sr} htmlFor={`${ids}-q`}>{doc ? "자료실 문서 검색" : "자료실 그림 검색"}</label>
          <input id={`${ids}-q`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목·태그로 찾기" maxLength={60} />
          <button type="submit">찾기</button>
        </form>
        <p className={styles.note}>
          {doc
            ? documentNote ?? "내 자료실 문서만 보입니다. 고른 문서의 글(앞 4,000자)을 문구 AI에 참고 자료로 함께 넘깁니다(txt·md 2MB, pdf·docx·pptx·xlsx 20MB 이하, pdf는 앞 20쪽)."
            : "내 자료실 그림만 보입니다. 고르면 이 프로그램용으로 한 장 복사해 넣습니다(jpg·png·webp)."}
        </p>
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        {data === null && !error ? <p className={styles.note} role="status">불러오는 중…</p> : null}
        {data !== null && items.length === 0 && !error ? (
          <p className={styles.note}>
            {query ? (doc ? "찾는 문서가 없습니다." : "찾는 그림이 없습니다.") : doc ? "자료실에 문서가 없습니다." : "자료실에 그림이 없습니다."} <Link href="/admin/library/upload">자료실에 올리기</Link>
          </p>
        ) : null}
        <ul className={styles.grid}>
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => pick(item)}
                disabled={!item.usable || busyId !== null}
                aria-label={item.usable ? `${item.title} ${doc ? "고르기" : "넣기"}` : `${item.title}(.${item.ext}) ${doc ? "고를 수 없음" : "넣을 수 없음"}`}
              >
                {item.thumbUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- 10분 서명 주소라 next/image 캐시를 쓰지 않는다(자료실 목록과 같음)
                  <img src={item.thumbUrl} alt="" loading="lazy" decoding="async" />
                ) : <span className={styles.mark} aria-hidden="true">{doc ? "📄" : "🖼"}</span>}
                <span className={styles.title}>{item.title}</span>
                {!item.usable ? <span className={styles.why}>{doc && ["txt", "md", "pdf", "docx", "pptx", "xlsx"].includes(item.ext) ? "크기가 커서 못 씀" : `.${item.ext}는 못 ${doc ? "씀" : "넣음"}`}</span> : null}
                {busyId === item.id ? <span className={styles.why} role="status">넣는 중…</span> : null}
              </button>
            </li>
          ))}
        </ul>
        {pages > 1 ? (
          <div className={styles.pages}>
            <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>이전</button>
            <span>{page} / {pages}</span>
            <button type="button" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages}>다음</button>
          </div>
        ) : null}
      </dialog>
    </>
  );
}
