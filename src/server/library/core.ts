/**
 * 자료실(관리자 전용) — 판정·검증·흐름(순수 + 주입). BE-LIBRARY-IMPL-ON-EBEEA96E-CC-BACKEND-01
 * - 실제 연결(Supabase service_role, storage)은 service.ts가 LibraryDeps로 넣는다. 여기에는 server-only·env가 없다.
 * - 모든 공개 함수는 첫 줄에서 승인 관리자 확인(resolveAdmin). DB도 트리거로 같은 불변 조건을 다시 지킨다.
 * - 파일은 비공개 버킷 library-files: 본파일 `{id}.{ext}`, 미리보기 `thumbs/{id}.webp`.
 */

export const LIBRARY_BUCKET = "library-files";
// 용량 상한 — 유료 전환 때는 이 세 값과 DB public.library_quota_bytes()(·파일 하나는 byte_size check·버킷 file_size_limit)만 바꾼다.
// 화면 안내 문구는 모두 이 값을 읽어 만든다(LIBRARY_ERROR_TEXT·format.ts).
export const LIBRARY_MAX_FILE_BYTES = 52_428_800; // 50MB — Supabase 무료 요금제 파일 상한(DB check·버킷과 같음)
export const LIBRARY_MAX_BATCH_BYTES = 209_715_200; // 200MB — 한 번에 올리는 파일 합계(주인님 지시 2026-12-07)
export const LIBRARY_QUOTA_BYTES = 943_718_400; // 900MiB — DB public.library_quota_bytes()와 같음(무료 1GB 중 100MB는 키트 그림용)
export const LIBRARY_MAX_FILES_PER_BATCH = 10;
export const LIBRARY_TRASH_DAYS = 30;
export const LIBRARY_PENDING_HOURS = 24; // 올리기 시작 뒤 이 시간 안에 완료 안 된 것은 cron이 치운다
export const LIBRARY_SIGNED_TTL_SECONDS = 600;
export const LIBRARY_THUMB_MAX_BYTES = 307_200; // 300KB
export const LIBRARY_TITLE_MAX = 120;
export const LIBRARY_DESCRIPTION_MAX = 2000;
export const LIBRARY_TAGS_MAX = 10;
export const LIBRARY_TAG_MAX = 30;
export const LIBRARY_NAME_MAX = 255;
export const LIBRARY_PAGE_SIZE_DEFAULT = 24;
export const LIBRARY_PAGE_SIZE_MAX = 100;
export const LIBRARY_Q_MAX = 100;

export type LibrarySection = "general" | "reference";
export type LibraryRefKind = "map" | "trip_photo" | "document" | "other";
export type LibraryKind = "image" | "audio" | "video" | "document" | "map" | "archive";
export type LibraryTab = "all" | "general" | "reference" | "trash";
export type LibrarySort = "latest" | "name" | "size" | "type";
/** 화면 형식 분류(주인님 확정 순서 2026-12-07: 이미지 / 음악 / 영상 / 문서 / 파일) */
export type LibraryFormat = "image" | "audio" | "video" | "document" | "file";

export const LIBRARY_SECTIONS: readonly LibrarySection[] = ["general", "reference"];
export const LIBRARY_REF_KINDS: readonly LibraryRefKind[] = ["map", "trip_photo", "document", "other"];
export const LIBRARY_TABS: readonly LibraryTab[] = ["all", "general", "reference", "trash"];
export const LIBRARY_SORTS: readonly LibrarySort[] = ["latest", "name", "size", "type"];
export const LIBRARY_FORMATS: readonly LibraryFormat[] = ["image", "audio", "video", "document", "file"];
/** 형식 분류 → 파일 갈래. 글 파일(txt·md)은 문서, 지도·압축은 파일 */
export const LIBRARY_FORMAT_KINDS: Readonly<Record<LibraryFormat, readonly LibraryKind[]>> = {
  image: ["image"],
  audio: ["audio"],
  video: ["video"],
  document: ["document"],
  file: ["map", "archive"],
};
export function formatOfKind(kind: LibraryKind): LibraryFormat {
  return (LIBRARY_FORMATS.find((f) => LIBRARY_FORMAT_KINDS[f].includes(kind)) ?? "file");
}

/** 확장자 → 갈래·MIME. DB 함수 library_kind_for_ext·library_mime_for_ext·버킷 allowed_mime_types와 같은 목록(시험으로 맞춤). */
export const LIBRARY_TYPES: Readonly<Record<string, { kind: LibraryKind; mime: string }>> = {
  jpg: { kind: "image", mime: "image/jpeg" },
  jpeg: { kind: "image", mime: "image/jpeg" },
  png: { kind: "image", mime: "image/png" },
  webp: { kind: "image", mime: "image/webp" },
  heic: { kind: "image", mime: "image/heic" },
  mp3: { kind: "audio", mime: "audio/mpeg" },
  m4a: { kind: "audio", mime: "audio/mp4" },
  wav: { kind: "audio", mime: "audio/wav" },
  mp4: { kind: "video", mime: "video/mp4" },
  mov: { kind: "video", mime: "video/quicktime" },
  webm: { kind: "video", mime: "video/webm" },
  pdf: { kind: "document", mime: "application/pdf" },
  docx: { kind: "document", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  xlsx: { kind: "document", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  pptx: { kind: "document", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  hwp: { kind: "document", mime: "application/x-hwp" },
  txt: { kind: "document", mime: "text/plain" },
  md: { kind: "document", mime: "text/markdown" },
  gpx: { kind: "map", mime: "application/gpx+xml" },
  kml: { kind: "map", mime: "application/vnd.google-earth.kml+xml" },
  kmz: { kind: "map", mime: "application/vnd.google-earth.kmz" },
  geojson: { kind: "map", mime: "application/geo+json" },
  zip: { kind: "archive", mime: "application/zip" },
};
/** 브라우저가 그릴 수 있어 미리보기(원본·작은 그림)를 만드는 형식. heic은 대부분 브라우저가 못 그린다. */
export const LIBRARY_PREVIEWABLE_EXTS: readonly string[] = ["jpg", "jpeg", "png", "webp"];

export type LibraryErrorCode =
  | "denied"
  | "not_ready"
  | "not_installed"
  | "invalid_input"
  | "unsupported_type"
  | "too_large"
  | "too_many_files"
  | "batch_too_large"
  | "quota_exceeded"
  | "upload_missing"
  | "not_found"
  | "not_in_trash"
  | "storage_error"
  | "db_error"
  | "kit_unsupported"
  | "doc_unsupported"
  | "doc_no_text"
  | "doc_encrypted"
  | "doc_unreadable";

/** 글감 문서 크기 상한(묶음 C: 내려받아 메모리에서 읽으므로 작게) */
export const LIBRARY_DOC_MAX_BYTES = 2 * 1024 * 1024;
/** pdf·docx·pptx·xlsx 글감 상한(글자 뽑기 2단계, Claude-master 승인 20MB) */
export const LIBRARY_DOC_RICH_MAX_BYTES = 20 * 1024 * 1024;

/** 상한 안내용 MB 표기(1MB = 1,048,576바이트, 소수 없이) */
export function mbText(bytes: number): string {
  return `${Math.round(bytes / 1_048_576)}MB`;
}

export const LIBRARY_ERROR_TEXT: Record<LibraryErrorCode, string> = {
  kit_unsupported: "프로그램에는 jpg·png·webp 그림만 가져갈 수 있습니다(heic·음악·영상·문서는 아직 안 됨).",
  doc_unsupported: `글감으로는 txt·md(${mbText(LIBRARY_DOC_MAX_BYTES)} 이하)와 pdf·docx·pptx·xlsx(${mbText(LIBRARY_DOC_RICH_MAX_BYTES)} 이하) 문서만 쓸 수 있습니다(hwp는 아직 안 됨).`,
  doc_no_text: "글자를 읽을 수 없는 문서입니다(스캔한 PDF·그림만 있는 문서 등).",
  doc_encrypted: "암호가 걸린 문서라 글자를 읽을 수 없습니다. 암호를 푼 파일로 다시 올려 주세요.",
  doc_unreadable: "문서가 너무 크거나 복잡해 글자를 읽지 못했습니다(앞 20쪽·15초까지만 읽습니다).",
  denied: "승인된 관리자만 자료실을 쓸 수 있습니다.",
  not_ready: "자료실 저장소가 아직 연결되지 않았습니다.",
  not_installed: "자료실이 아직 설치되지 않았습니다(DB 적용 전).",
  invalid_input: "입력값을 확인해 주세요.",
  unsupported_type: "올릴 수 없는 파일 형식입니다.",
  too_large: `파일 하나는 ${mbText(LIBRARY_MAX_FILE_BYTES)}까지 올릴 수 있습니다.`,
  too_many_files: `한 번에 ${LIBRARY_MAX_FILES_PER_BATCH}개까지 올릴 수 있습니다.`,
  batch_too_large: `한 번에 올리는 파일은 합계 ${mbText(LIBRARY_MAX_BATCH_BYTES)}까지입니다. 나눠서 올려 주세요.`,
  quota_exceeded: `자료실 용량(${mbText(LIBRARY_QUOTA_BYTES)})이 모자랍니다. 휴지통을 비우거나 다른 파일을 지운 뒤 다시 올려 주세요.`,
  upload_missing: "파일이 저장소에 올라가지 않았습니다. 다시 올려 주세요.",
  not_found: "자료를 찾을 수 없습니다.",
  not_in_trash: "휴지통에 있는 자료만 영구 삭제할 수 있습니다.",
  storage_error: "저장소 처리에 실패했습니다. 잠시 뒤 다시 시도해 주세요.",
  db_error: "자료실 처리에 실패했습니다. 잠시 뒤 다시 시도해 주세요.",
};

export type Fail = { ok: false; code: LibraryErrorCode };
const fail = (code: LibraryErrorCode): Fail => ({ ok: false, code });

// ---------------------------------------------------------------------------
// 데이터 모양
// ---------------------------------------------------------------------------
/** DB 행(snake_case, service.ts가 그대로 넘김) */
export type LibraryRow = {
  id: string;
  status: "pending" | "ready";
  section: LibrarySection;
  ref_kind: LibraryRefKind | null;
  title: string;
  description: string;
  tags: string[];
  original_name: string;
  ext: string;
  kind: LibraryKind;
  mime_type: string;
  byte_size: number;
  width: number | null;
  height: number | null;
  storage_path: string;
  has_thumb: boolean;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
  ready_at: string | null;
  deleted_at: string | null;
};

/** 화면이 쓰는 모양 */
export type LibraryItem = {
  id: string;
  section: LibrarySection;
  refKind: LibraryRefKind | null;
  title: string;
  description: string;
  tags: string[];
  originalName: string;
  ext: string;
  kind: LibraryKind;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  hasThumb: boolean;
  thumbUrl: string | null;
  uploadedBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  purgeAt: string | null;
};

export type LibraryCounts = { all: number; general: number; reference: number; trash: number };
export type LibraryUsage = { usedBytes: number; quotaBytes: number };

export type LibraryListQuery = {
  tab?: LibraryTab;
  refKind?: LibraryRefKind;
  format?: LibraryFormat;
  tag?: string;
  q?: string;
  sort?: LibrarySort;
  page?: number;
  pageSize?: number;
};
export type LibraryListResult =
  | { ok: true; items: LibraryItem[]; total: number; page: number; pageSize: number; counts: LibraryCounts; usage: LibraryUsage }
  | Fail;

export type LibraryStatus = { ready: true } | { ready: false; reason: "not_configured" | "denied" | "not_installed" };

// ---------------------------------------------------------------------------
// 주입 연결
// ---------------------------------------------------------------------------
export type DbError = { code?: string; message?: string };
export type Res<T> = { ok: true; data: T } | { ok: false; error: DbError };

export type ListFilter = {
  tab: LibraryTab;
  refKind: LibraryRefKind | null;
  /** 형식 분류(이미지·음악·영상·문서·파일). null이면 모두 */
  format: LibraryFormat | null;
  tag: string | null;
  /** 이미 다듬은 검색어(제목·설명·원본 이름 부분 일치, 태그는 정확히 일치) */
  q: string | null;
  sort: LibrarySort;
  offset: number;
  limit: number;
};
/** 저장소가 받는 목록 조건: 화면 조건 + 본인 계정(계정별 자료실, 주인님 결정 2026-12-07) */
export type OwnedListFilter = ListFilter & { owner: string };
export type StatsRow = {
  all_count: number; general_count: number; reference_count: number; trash_count: number; pending_count: number;
  used_bytes: number; quota_bytes: number;
};
export type NewPendingRow = Pick<
  LibraryRow,
  "id" | "section" | "ref_kind" | "title" | "original_name" | "ext" | "kind" | "mime_type" | "byte_size" | "storage_path" | "uploaded_by"
>;
export type LibraryPatch = Partial<
  Pick<LibraryRow, "status" | "section" | "ref_kind" | "title" | "description" | "tags" | "byte_size" | "width" | "height" | "has_thumb" | "deleted_at">
>;

export interface LibraryRepo {
  stats(): Promise<Res<StatsRow>>;
  list(filter: OwnedListFilter): Promise<Res<{ rows: LibraryRow[]; total: number }>>;
  get(id: string): Promise<Res<LibraryRow | null>>;
  insertPending(row: NewPendingRow): Promise<Res<LibraryRow>>;
  update(id: string, patch: LibraryPatch): Promise<Res<LibraryRow | null>>;
  remove(id: string): Promise<Res<boolean>>;
  profileNames(ids: string[]): Promise<Res<Record<string, string>>>;
  listExpired(trashedBefore: string, pendingBefore: string, limit: number): Promise<Res<LibraryRow[]>>;
}
export interface LibraryStorage {
  signUpload(path: string): Promise<Res<{ signedUrl: string }>>;
  /** 순서대로 서명 주소(실패한 칸은 null). downloadName이 있으면 그 이름으로 내려받게 한다. */
  signDownload(paths: string[], ttlSeconds: number, downloadName?: string): Promise<Res<(string | null)[]>>;
  /** 객체 크기. 없으면 null */
  stat(path: string): Promise<Res<{ size: number } | null>>;
  remove(paths: string[]): Promise<Res<true>>;
}
export type AdminCheck = { ok: true; userId: string } | { ok: false; reason: "denied" | "not_ready" };
export type LibraryDeps = {
  resolveAdmin(): Promise<AdminCheck>;
  /** 저장소 연결(키 없으면 null → not_ready) */
  connect(): Promise<{ repo: LibraryRepo; storage: LibraryStorage } | null>;
  now(): Date;
  newId(): string;
};

// ---------------------------------------------------------------------------
// 순수 도움 함수
// ---------------------------------------------------------------------------
const CONTROL = /[\u0000-\u001f\u007f]/g;
const CONTROL_KEEP_LINES = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 코드포인트 기준 자르기(한글·이모지 깨짐 방지, DB char_length와 같은 기준) */
export function cutChars(s: string, max: number): string {
  const cps = Array.from(s);
  return cps.length <= max ? s : cps.slice(0, max).join("");
}
const charLen = (s: string) => Array.from(s).length;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

/** 원본 파일 이름 다듬기: 경로 조각 제거, 제어 문자·빗금 → '_', 앞뒤 공백 제거, 255자 */
export function cleanOriginalName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const base = raw.split(/[\\/]/).pop() ?? "";
  const s = cutChars(base.replace(CONTROL, "_").trim(), LIBRARY_NAME_MAX);
  return s.length ? s : null;
}

/** 확장자(소문자). 점이 없거나 목록 밖이면 null */
export function extOf(name: string): string | null {
  const i = name.lastIndexOf(".");
  if (i <= 0 || i === name.length - 1) return null;
  const ext = name.slice(i + 1).toLowerCase();
  return Object.prototype.hasOwnProperty.call(LIBRARY_TYPES, ext) ? ext : null;
}

/** 제목 기본값: 파일 이름에서 확장자를 뺀 것(공백 정리, 120자). 비면 '제목 없음' */
export function defaultTitle(name: string): string {
  const i = name.lastIndexOf(".");
  const stem = (i > 0 ? name.slice(0, i) : name).replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  const t = cutChars(stem, LIBRARY_TITLE_MAX).trim();
  return t.length ? t : "제목 없음";
}

export function parseTitle(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  if (!t.length || charLen(t) > LIBRARY_TITLE_MAX || /[\u0000-\u001f\u007f]/.test(t)) return null;
  return t;
}

export function parseDescription(v: unknown): string | null {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") return null;
  const d = v.replace(/\r\n?/g, "\n").replace(CONTROL_KEEP_LINES, "");
  return charLen(d) > LIBRARY_DESCRIPTION_MAX ? null : d;
}

/** 태그: 문자열 배열 또는 쉼표 구분 글. 다듬고 대소문자 무시 중복 제거. 개수·길이 넘으면 null */
export function parseTags(v: unknown): string[] | null {
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : v === undefined || v === null ? [] : null;
  if (!list) return null;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (typeof raw !== "string") return null;
    const t = raw.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
    if (!t.length) continue;
    if (charLen(t) > LIBRARY_TAG_MAX) return null;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out.length > LIBRARY_TAGS_MAX ? null : out;
}

/** 구분·레퍼런스 종류 짝: 일반이면 종류 없음, 레퍼런스면 종류 필수(없으면 '기타') */
export function parsePlacement(section: unknown, refKind: unknown): { section: LibrarySection; ref_kind: LibraryRefKind | null } | null {
  if (section === "general") return refKind === undefined || refKind === null || refKind === "" ? { section, ref_kind: null } : null;
  if (section === "reference") {
    if (refKind === undefined || refKind === null || refKind === "") return { section, ref_kind: "other" };
    return LIBRARY_REF_KINDS.includes(refKind as LibraryRefKind) ? { section, ref_kind: refKind as LibraryRefKind } : null;
  }
  return null;
}

/** 검색어: 제어 문자·PostgREST 필터 구분 글자 제거, 100자. 비면 null */
export function cleanQuery(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = cutChars(v.replace(CONTROL, " ").replace(/[,(){}*%\\"]/g, " ").replace(/\s+/g, " ").trim(), LIBRARY_Q_MAX);
  return s.length ? s : null;
}

export function normalizeListQuery(q: LibraryListQuery | undefined): ListFilter {
  const tab = LIBRARY_TABS.includes(q?.tab as LibraryTab) ? (q!.tab as LibraryTab) : "all";
  const sort = LIBRARY_SORTS.includes(q?.sort as LibrarySort) ? (q!.sort as LibrarySort) : "latest";
  const refKind = tab !== "general" && LIBRARY_REF_KINDS.includes(q?.refKind as LibraryRefKind) ? (q!.refKind as LibraryRefKind) : null;
  const tagList = q?.tag === undefined ? [] : parseTags([q.tag]);
  const tag = tagList && tagList.length === 1 ? tagList[0]! : null;
  const pageSize = Number.isInteger(q?.pageSize) ? Math.min(Math.max(q!.pageSize!, 1), LIBRARY_PAGE_SIZE_MAX) : LIBRARY_PAGE_SIZE_DEFAULT;
  const page = Number.isInteger(q?.page) && q!.page! >= 1 ? Math.min(q!.page!, 10_000) : 1;
  const format = LIBRARY_FORMATS.includes(q?.format as LibraryFormat) ? (q!.format as LibraryFormat) : null;
  return { tab, refKind, format, tag, q: cleanQuery(q?.q), sort, offset: (page - 1) * pageSize, limit: pageSize };
}

export function thumbPath(id: string): string {
  return `thumbs/${id}.webp`;
}

/** 내려받기 파일 이름: 제목.확장자(파일 이름에 못 쓰는 글자는 '_') */
export function downloadName(row: Pick<LibraryRow, "title" | "ext">): string {
  const stem = cutChars(row.title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_").trim(), 150) || "자료";
  return `${stem}.${row.ext}`;
}

export function purgeAtOf(deletedAt: string | null): string | null {
  if (!deletedAt) return null;
  const t = Date.parse(deletedAt);
  return Number.isFinite(t) ? new Date(t + LIBRARY_TRASH_DAYS * 86_400_000).toISOString() : null;
}

export function toItem(row: LibraryRow, names: Record<string, string>, thumbUrl: string | null): LibraryItem {
  return {
    id: row.id,
    section: row.section,
    refKind: row.ref_kind,
    title: row.title,
    description: row.description,
    tags: row.tags ?? [],
    originalName: row.original_name,
    ext: row.ext,
    kind: row.kind,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    width: row.width,
    height: row.height,
    hasThumb: row.has_thumb,
    thumbUrl,
    uploadedBy: row.uploaded_by ? { id: row.uploaded_by, name: names[row.uploaded_by] ?? "관리자" } : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    purgeAt: purgeAtOf(row.deleted_at),
  };
}

/** DB 오류 → 화면 코드. 트리거 메시지·표 없음(42P01, PostgREST PGRST205)을 구분한다. */
export function codeOfDbError(e: DbError): LibraryErrorCode {
  const msg = e.message ?? "";
  if (msg.includes("LIBRARY_QUOTA_EXCEEDED")) return "quota_exceeded";
  if (msg.includes("LIBRARY_DELETE_NEEDS_TRASH")) return "not_in_trash";
  if (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202") return "not_installed";
  if (e.code === "23514" || e.code === "22001" || e.code === "22P02") return "invalid_input";
  return "db_error";
}

// ---------------------------------------------------------------------------
// 흐름
// ---------------------------------------------------------------------------
type Ctx = { userId: string; repo: LibraryRepo; storage: LibraryStorage };

async function gate(deps: LibraryDeps): Promise<Ctx | Fail> {
  const admin = await deps.resolveAdmin();
  if (!admin.ok) return fail(admin.reason);
  const conn = await deps.connect();
  if (!conn) return fail("not_ready");
  return { userId: admin.userId, ...conn };
}

async function namesFor(repo: LibraryRepo, rows: LibraryRow[]): Promise<Record<string, string>> {
  const ids = [...new Set(rows.map((r) => r.uploaded_by).filter((x): x is string => !!x))];
  if (!ids.length) return {};
  const r = await repo.profileNames(ids);
  return r.ok ? r.data : {}; // 이름은 없어도 목록은 보인다('관리자'로 표시)
}

export async function libraryStatus(deps: LibraryDeps): Promise<LibraryStatus> {
  const admin = await deps.resolveAdmin();
  if (!admin.ok) return { ready: false, reason: admin.reason === "not_ready" ? "not_configured" : "denied" };
  const conn = await deps.connect();
  if (!conn) return { ready: false, reason: "not_configured" };
  const s = await conn.repo.stats();
  if (!s.ok && codeOfDbError(s.error) === "not_installed") return { ready: false, reason: "not_installed" };
  return { ready: true };
}

export async function listItems(deps: LibraryDeps, query?: LibraryListQuery): Promise<LibraryListResult> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  const filter = normalizeListQuery(query);
  const [stats, list] = await Promise.all([g.repo.stats(), g.repo.list({ ...filter, owner: g.userId })]);
  if (!stats.ok) return fail(codeOfDbError(stats.error));
  if (!list.ok) return fail(codeOfDbError(list.error));
  const rows = list.data.rows;
  const thumbRows = rows.filter((r) => r.has_thumb);
  let thumbs: (string | null)[] = [];
  if (thumbRows.length) {
    const signed = await g.storage.signDownload(thumbRows.map((r) => thumbPath(r.id)), LIBRARY_SIGNED_TTL_SECONDS);
    thumbs = signed.ok ? signed.data : []; // 서명 실패면 아이콘으로 보인다
  }
  const thumbOf = new Map(thumbRows.map((r, i) => [r.id, thumbs[i] ?? null]));
  const names = await namesFor(g.repo, rows);
  const s = stats.data;
  return {
    ok: true,
    items: rows.map((r) => toItem(r, names, thumbOf.get(r.id) ?? null)),
    total: list.data.total,
    page: filter.offset / filter.limit + 1,
    pageSize: filter.limit,
    counts: { all: Number(s.all_count), general: Number(s.general_count), reference: Number(s.reference_count), trash: Number(s.trash_count) },
    usage: { usedBytes: Number(s.used_bytes), quotaBytes: Number(s.quota_bytes) },
  };
}

/**
 * 본인 자료만 읽는다(계정별 자료실, 주인님 결정 2026-12-07 "다른 계정 파일은 절대 안 보이게").
 * DB 읽기 정책도 본인 것만 돌려주지만, 쓰기는 service_role이라 정책이 막지 않으므로 여기서 한 번 더 확인한다.
 * 남의 자료는 "없음"과 똑같이 답한다(있는지조차 알리지 않음).
 */
async function ownRow(g: Ctx, id: string): Promise<Res<LibraryRow | null>> {
  const r = await g.repo.get(id);
  if (!r.ok) return r;
  return { ok: true, data: r.data && r.data.uploaded_by === g.userId ? r.data : null };
}

async function readyRow(g: Ctx, id: unknown): Promise<LibraryRow | Fail> {
  if (!isUuid(id)) return fail("invalid_input");
  const r = await ownRow(g, id);
  if (!r.ok) return fail(codeOfDbError(r.error));
  if (!r.data || r.data.status !== "ready") return fail("not_found");
  return r.data;
}

export async function getItem(deps: LibraryDeps, id: unknown): Promise<{ ok: true; item: LibraryItem; previewUrl: string | null } | Fail> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  const row = await readyRow(g, id);
  if ("ok" in row) return row;
  const paths: string[] = [];
  if (LIBRARY_PREVIEWABLE_EXTS.includes(row.ext)) paths.push(row.storage_path);
  if (row.has_thumb) paths.push(thumbPath(row.id));
  let previewUrl: string | null = null;
  let thumbUrl: string | null = null;
  if (paths.length) {
    const s = await g.storage.signDownload(paths, LIBRARY_SIGNED_TTL_SECONDS);
    if (s.ok) {
      if (LIBRARY_PREVIEWABLE_EXTS.includes(row.ext)) previewUrl = s.data[0] ?? null;
      if (row.has_thumb) thumbUrl = s.data[paths.length - 1] ?? null;
    }
  }
  return { ok: true, item: toItem(row, await namesFor(g.repo, [row]), thumbUrl), previewUrl };
}

export type UploadRequestFile = { clientKey?: unknown; name?: unknown; size?: unknown; section?: unknown; refKind?: unknown };
export type PreparedUpload = {
  clientKey: string;
  id: string;
  signedUrl: string;
  contentType: string;
  thumb: { signedUrl: string; contentType: "image/webp" } | null;
};
export type PrepareResult = { ok: true; uploads: PreparedUpload[]; rejected: { clientKey: string; code: LibraryErrorCode }[] } | Fail;

/**
 * 올리기 준비: 파일마다 검사 → pending 행(용량 예약) → 서명 업로드 주소.
 * 한 파일이 막혀도 나머지는 계속한다(rejected에 이유). 용량은 DB 트리거가 행 단위로 최종 판정한다.
 */
export async function prepareUploads(deps: LibraryDeps, input: { files?: unknown }): Promise<PrepareResult> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  if (!Array.isArray(input?.files) || input.files.length === 0) return fail("invalid_input");
  if (input.files.length > LIBRARY_MAX_FILES_PER_BATCH) return fail("too_many_files");
  // 한 번에 올리는 합계(신고 크기). 넘으면 하나도 예약하지 않는다. 실제 크기는 완료 때 다시 재고, 합계 상한은 DB가 최종 판정.
  const declared = (input.files as UploadRequestFile[]).reduce((n, f) => n + (typeof f?.size === "number" && Number.isFinite(f.size) && f.size > 0 ? f.size : 0), 0);
  if (declared > LIBRARY_MAX_BATCH_BYTES) return fail("batch_too_large");

  const uploads: PreparedUpload[] = [];
  const rejected: { clientKey: string; code: LibraryErrorCode }[] = [];
  const keys = new Set<string>();
  for (const [i, f] of (input.files as UploadRequestFile[]).entries()) {
    const clientKey = typeof f?.clientKey === "string" && f.clientKey.length > 0 && f.clientKey.length <= 64 ? f.clientKey : `f${i}`;
    if (keys.has(clientKey)) {
      rejected.push({ clientKey: `${clientKey}#${i}`, code: "invalid_input" });
      continue;
    }
    keys.add(clientKey);
    const name = cleanOriginalName(f?.name);
    const placement = parsePlacement(f?.section, f?.refKind);
    const size = typeof f?.size === "number" && Number.isInteger(f.size) ? f.size : NaN;
    if (!name || !placement || !(size >= 1)) {
      rejected.push({ clientKey, code: "invalid_input" });
      continue;
    }
    const ext = extOf(name);
    if (!ext) {
      rejected.push({ clientKey, code: "unsupported_type" });
      continue;
    }
    if (size > LIBRARY_MAX_FILE_BYTES) {
      rejected.push({ clientKey, code: "too_large" });
      continue;
    }
    const id = deps.newId();
    const type = LIBRARY_TYPES[ext]!;
    const ins = await g.repo.insertPending({
      id, ...placement, title: defaultTitle(name), original_name: name, ext, kind: type.kind, mime_type: type.mime,
      byte_size: size, storage_path: `${id}.${ext}`, uploaded_by: g.userId,
    });
    if (!ins.ok) {
      rejected.push({ clientKey, code: codeOfDbError(ins.error) });
      continue;
    }
    const main = await g.storage.signUpload(`${id}.${ext}`);
    if (!main.ok) {
      await g.repo.remove(id); // 예약 풀기(pending이라 지울 수 있음)
      rejected.push({ clientKey, code: "storage_error" });
      continue;
    }
    let thumb: PreparedUpload["thumb"] = null;
    if (LIBRARY_PREVIEWABLE_EXTS.includes(ext)) {
      const t = await g.storage.signUpload(thumbPath(id));
      if (t.ok) thumb = { signedUrl: t.data.signedUrl, contentType: "image/webp" }; // 미리보기는 없어도 된다
    }
    uploads.push({ clientKey, id, signedUrl: main.data.signedUrl, contentType: type.mime, thumb });
  }
  return { ok: true, uploads, rejected };
}

function parseDim(v: unknown): number | null | undefined {
  if (v === undefined || v === null) return null;
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 100_000 ? v : undefined;
}

/**
 * 올리기 완료: 저장소에 실제로 있는지·크기 확인 → 실제 크기로 고치고 ready.
 * 없거나 50MB 넘으면 행·객체를 치우고 실패. 미리보기는 있고 300KB 이하일 때만 인정(아니면 지움).
 */
export async function completeUpload(
  deps: LibraryDeps,
  input: { id?: unknown; width?: unknown; height?: unknown; hasThumb?: unknown },
): Promise<{ ok: true; item: LibraryItem } | Fail> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  if (!isUuid(input?.id)) return fail("invalid_input");
  const r = await ownRow(g, input.id);
  if (!r.ok) return fail(codeOfDbError(r.error));
  const row = r.data;
  if (!row || row.status !== "pending") return fail("not_found");

  const st = await g.storage.stat(row.storage_path);
  if (!st.ok) return fail("storage_error");
  if (!st.data || st.data.size < 1 || st.data.size > LIBRARY_MAX_FILE_BYTES) {
    await g.storage.remove([row.storage_path, thumbPath(row.id)]);
    await g.repo.remove(row.id);
    return fail(st.data ? "too_large" : "upload_missing");
  }

  let width = parseDim(input.width);
  let height = parseDim(input.height);
  if (width === undefined || height === undefined || row.kind !== "image" || width === null || height === null) {
    width = null;
    height = null;
  }
  let hasThumb = false;
  if (input.hasThumb === true && row.kind === "image" && LIBRARY_PREVIEWABLE_EXTS.includes(row.ext)) {
    const t = await g.storage.stat(thumbPath(row.id));
    if (t.ok && t.data && t.data.size >= 1 && t.data.size <= LIBRARY_THUMB_MAX_BYTES) hasThumb = true;
  }
  // 인정하지 않은 미리보기는 남기지 않는다(hasThumb=false로 완료·너무 큼·그림 아님). 미리보기는 합계 용량 밖이라 남으면 새는 자리다.
  // 없는 객체 지우기는 Supabase에서 오류가 아니다. 실패해도 완료는 막지 않는다(영구 삭제·cron이 thumbs 경로를 다시 지움).
  if (!hasThumb) await g.storage.remove([thumbPath(row.id)]);

  const u = await g.repo.update(row.id, { status: "ready", byte_size: st.data.size, width, height, has_thumb: hasThumb });
  if (!u.ok) {
    const code = codeOfDbError(u.error);
    if (code === "quota_exceeded") {
      // 신고 크기보다 실제가 커서 상한을 넘은 경우: 올린 것을 치운다
      await g.storage.remove([row.storage_path, thumbPath(row.id)]);
      await g.repo.remove(row.id);
    }
    return fail(code);
  }
  if (!u.data) return fail("not_found");
  return { ok: true, item: toItem(u.data, await namesFor(g.repo, [u.data]), null) };
}

/** 올리기 취소·실패: pending 행과 (올라갔다면) 객체를 치운다. ready는 건드리지 않는다. */
export async function cancelUpload(deps: LibraryDeps, input: { id?: unknown }): Promise<{ ok: true } | Fail> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  if (!isUuid(input?.id)) return fail("invalid_input");
  const r = await ownRow(g, input.id);
  if (!r.ok) return fail(codeOfDbError(r.error));
  if (!r.data || r.data.status !== "pending") return fail("not_found");
  await g.storage.remove([r.data.storage_path, thumbPath(r.data.id)]);
  const d = await g.repo.remove(r.data.id);
  return d.ok ? { ok: true } : fail(codeOfDbError(d.error));
}

export async function updateItem(
  deps: LibraryDeps,
  input: { id?: unknown; title?: unknown; description?: unknown; tags?: unknown; section?: unknown; refKind?: unknown },
): Promise<{ ok: true; item: LibraryItem } | Fail> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  const row = await readyRow(g, input?.id);
  if ("ok" in row) return row;
  const title = parseTitle(input.title);
  const description = parseDescription(input.description);
  const tags = parseTags(input.tags);
  const placement = parsePlacement(input.section, input.refKind);
  if (title === null || description === null || tags === null || placement === null) return fail("invalid_input");
  const u = await g.repo.update(row.id, { title, description, tags, ...placement });
  if (!u.ok) return fail(codeOfDbError(u.error));
  if (!u.data) return fail("not_found");
  return { ok: true, item: toItem(u.data, await namesFor(g.repo, [u.data]), null) };
}

/**
 * 이름만 바꾸기(목록에서 바로, 주인님 지시 2026-12-07). 다른 칸은 그대로.
 * 내려받기 이름은 제목+원래 확장자라(downloadName) 확장자는 못 바꾼다. 끝에 같은 확장자를 붙여 쓰면 떼어 낸다(사진.jpg → 사진).
 */
export async function renameItem(deps: LibraryDeps, input: { id?: unknown; title?: unknown }): Promise<{ ok: true; item: LibraryItem } | Fail> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  const row = await readyRow(g, input?.id);
  if ("ok" in row) return row;
  let raw = typeof input.title === "string" ? input.title.trim() : input.title;
  if (typeof raw === "string" && raw.toLowerCase().endsWith(`.${row.ext}`) && raw.length > row.ext.length + 1) raw = raw.slice(0, -(row.ext.length + 1));
  const title = parseTitle(raw);
  if (title === null) return fail("invalid_input");
  if (title === row.title) return { ok: true, item: toItem(row, await namesFor(g.repo, [row]), null) };
  const u = await g.repo.update(row.id, { title });
  if (!u.ok) return fail(codeOfDbError(u.error));
  if (!u.data) return fail("not_found");
  return { ok: true, item: toItem(u.data, await namesFor(g.repo, [u.data]), null) };
}

export async function trashItem(deps: LibraryDeps, input: { id?: unknown }): Promise<{ ok: true } | Fail> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  const row = await readyRow(g, input?.id);
  if ("ok" in row) return row;
  if (row.deleted_at) return { ok: true }; // 이미 휴지통(두 번 눌러도 같은 결과)
  const u = await g.repo.update(row.id, { deleted_at: deps.now().toISOString() }); // 시각은 DB가 now()로 다시 정함
  return u.ok ? { ok: true } : fail(codeOfDbError(u.error));
}

export async function restoreItem(deps: LibraryDeps, input: { id?: unknown }): Promise<{ ok: true } | Fail> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  const row = await readyRow(g, input?.id);
  if ("ok" in row) return row;
  if (!row.deleted_at) return { ok: true };
  const u = await g.repo.update(row.id, { deleted_at: null });
  return u.ok ? { ok: true } : fail(codeOfDbError(u.error));
}

/** 영구 삭제(휴지통에 있는 것만): 객체 먼저 지우고 행을 지운다. 객체 삭제가 실패하면 행은 남겨 다시 시도할 수 있게. */
export async function purgeItem(deps: LibraryDeps, input: { id?: unknown }): Promise<{ ok: true } | Fail> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  const row = await readyRow(g, input?.id);
  if ("ok" in row) return row;
  if (!row.deleted_at) return fail("not_in_trash");
  const s = await g.storage.remove([row.storage_path, thumbPath(row.id)]);
  if (!s.ok) return fail("storage_error");
  const d = await g.repo.remove(row.id);
  return d.ok ? { ok: true } : fail(codeOfDbError(d.error));
}

export async function downloadUrl(deps: LibraryDeps, input: { id?: unknown }): Promise<{ ok: true; url: string } | Fail> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  const row = await readyRow(g, input?.id);
  if ("ok" in row) return row;
  const s = await g.storage.signDownload([row.storage_path], LIBRARY_SIGNED_TTL_SECONDS, downloadName(row));
  if (!s.ok || !s.data[0]) return fail("storage_error");
  return { ok: true, url: s.data[0] };
}

/**
 * cron 전용(관리자 확인 대신 CRON_SECRET을 route가 확인): 휴지통 30일 지난 것 + 올리는 중 24시간 지난 것을 영구 삭제.
 * 한 번에 최대 limit건. 객체 삭제 실패한 건은 남겨 다음 날 다시.
 */
export async function purgeExpired(
  conn: { repo: LibraryRepo; storage: LibraryStorage },
  now: Date,
  limit = 200,
): Promise<{ ok: true; purged: number; failed: number } | Fail> {
  const trashedBefore = new Date(now.getTime() - LIBRARY_TRASH_DAYS * 86_400_000).toISOString();
  const pendingBefore = new Date(now.getTime() - LIBRARY_PENDING_HOURS * 3_600_000).toISOString();
  const list = await conn.repo.listExpired(trashedBefore, pendingBefore, limit);
  if (!list.ok) return fail(codeOfDbError(list.error));
  let purged = 0;
  let failed = 0;
  for (const row of list.data) {
    const s = await conn.storage.remove([row.storage_path, thumbPath(row.id)]);
    if (!s.ok) {
      failed++;
      continue;
    }
    const d = await conn.repo.remove(row.id);
    if (d.ok && d.data) purged++;
    else failed++;
  }
  return { ok: true, purged, failed };
}

// ---------------------------------------------------------------------------
// 키트로 가져가기(묶음 B, 주인님 결정 2026-12-07): 자료실(비공개) 그림을 키트 공개 보관함으로 복사해 그 공개 주소를 돌려준다.
// 키트는 원래 "올리기 끝"에 받던 것과 같은 공개 주소를 받으므로 키트 안쪽 코드는 그대로. 원본은 비공개로 남는다.
// 복사본 경로 = 각 키트가 원래 올리는 경로(R2, Tester 보완): 키트의 정리 작업(쓰레드 30일·블로그 30일·인스타 장 지우기·카드뉴스 프로젝트 지우기)이
// 원래 그림과 똑같이 복사본도 치운다. 키트 정리 규칙은 넓히지 않는다(키트 그대로 원칙). 모두 <본인 계정 번호>/로 시작해 본인 폴더 정책과도 맞음.
// ---------------------------------------------------------------------------
export type LibraryKitTarget = "threads" | "insta" | "cardnews" | "blog";
export const LIBRARY_KIT_TARGETS: Record<LibraryKitTarget, { label: string; bucket: string; dir: string }> = {
  threads: { label: "쓰레드", bucket: "post-images", dir: "" }, // PostForm·photos: <계정>/<id>.<확장자>, 정리는 계정 폴더 바로 아래만
  insta: { label: "인스타", bucket: "insta-post-images", dir: "" }, // 피드 무료 사진과 같은 <계정>/<id>.jpg
  cardnews: { label: "카드뉴스", bucket: "cardnews-images", dir: "" }, // 배경 무료 사진과 같은 <계정>/<id>.webp
  blog: { label: "블로그", bucket: "blog-post-images", dir: "ai-auto-blog/" }, // 편집기 첨부와 같은 <계정>/ai-auto-blog/<id>.<확장자>
};
/** 키트 보관함 안 복사본 경로(키트 원래 경로와 같은 모양) */
export const kitCopyPath = (target: LibraryKitTarget, userId: string, id: string, ext: string) => `${userId}/${LIBRARY_KIT_TARGETS[target].dir}${id}.${ext}`;
/** 서버에서 변환할 수 있는 그림만(heic는 sharp 기본 꾸러미가 못 읽음) */
export const LIBRARY_KIT_EXTS: readonly string[] = ["jpg", "jpeg", "png", "webp"];
export const isKitTarget = (v: unknown): v is LibraryKitTarget => typeof v === "string" && Object.hasOwn(LIBRARY_KIT_TARGETS, v);
export const kitUsable = (item: { kind: string; ext: string }) => item.kind === "image" && LIBRARY_KIT_EXTS.includes(item.ext);

export type KitImage = { bytes: Uint8Array; mime: string; ext: string };
export type KitCopier = {
  download(path: string): Promise<Res<Uint8Array>>;
  /** 키트별 형식으로 바꿈(인스타·쓰레드·블로그 JPEG, 카드뉴스 배경 WebP). 못 읽으면 null */
  convert(target: LibraryKitTarget, bytes: Uint8Array, mime: string): Promise<KitImage | null>;
  upload(bucket: string, path: string, img: KitImage): Promise<Res<true>>;
  publicUrl(bucket: string, path: string): string;
};

export async function copyToKit(
  deps: LibraryDeps,
  kit: KitCopier,
  input: { id?: unknown; target?: unknown },
): Promise<{ ok: true; url: string } | Fail> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  if (!isKitTarget(input?.target)) return fail("invalid_input");
  const row = await readyRow(g, input?.id);
  if ("ok" in row) return row;
  if (row.deleted_at) return fail("not_found"); // 휴지통 것은 못 가져감
  if (!kitUsable(row)) return fail("kit_unsupported");
  const src = await kit.download(row.storage_path);
  if (!src.ok) return fail("storage_error");
  const img = await kit.convert(input.target, src.data, row.mime_type);
  if (!img) return fail("kit_unsupported");
  const { bucket } = LIBRARY_KIT_TARGETS[input.target];
  const path = kitCopyPath(input.target, g.userId, deps.newId(), img.ext);
  const up = await kit.upload(bucket, path, img);
  if (!up.ok) return fail("storage_error");
  return { ok: true, url: kit.publicUrl(bucket, path) };
}

// ── 묶음 C: 자료실 문서를 AI 글감으로(주인님 결정 2026-12-07, 1단계 txt·md) ──
/** 글감으로 읽는 문서 형식(그대로 읽힘). pdf·docx·hwp는 글자 뽑는 꾸러미가 필요해 2단계 */
export const LIBRARY_DOC_PLAIN_EXTS: readonly string[] = ["txt", "md"];
/** 글자 뽑기가 필요한 형식(doc-extract.ts: jszip·unpdf) */
export const LIBRARY_DOC_RICH_EXTS: readonly string[] = ["pdf", "docx", "pptx", "xlsx"];
export const LIBRARY_DOC_EXTS: readonly string[] = [...LIBRARY_DOC_PLAIN_EXTS, ...LIBRARY_DOC_RICH_EXTS];
export const docMaxBytes = (ext: string) => (LIBRARY_DOC_RICH_EXTS.includes(ext) ? LIBRARY_DOC_RICH_MAX_BYTES : LIBRARY_DOC_MAX_BYTES);
/** 문구 AI에 넘기는 최대 글자 수(카드뉴스 수집 글과 같은 4,000자) */
export const LIBRARY_DOC_MAX_CHARS = 4000;
export const docUsable = (item: { kind: string; ext: string; byteSize?: number; byte_size?: number }) =>
  item.kind === "document" && LIBRARY_DOC_EXTS.includes(item.ext) && Number(item.byteSize ?? item.byte_size ?? 0) <= docMaxBytes(item.ext);

/** UTF-8로 읽고(깨진 글자는 대체), 첫 BOM 제거, 줄끝 통일, 글자 수 상한(이모지 안 쪼갬) */
export function docText(bytes: Uint8Array, max = LIBRARY_DOC_MAX_CHARS): string {
  return cleanDocText(new TextDecoder("utf-8").decode(bytes), max);
}
/** 뽑은 글자 정리(첫 BOM 제거·줄끝 통일·글자 수 상한) */
export function cleanDocText(raw: string, max = LIBRARY_DOC_MAX_CHARS): string {
  const t = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  return Array.from(t).slice(0, max).join("").trim();
}

/** 글감 문서를 못 쓴 이유 중 회원에게 알려 줄 것(형식·글자 없음·너무 큼). 나머지(없음·권한)는 null → 화면 기본 안내 */
export function docFailNote(code: LibraryErrorCode): string | null {
  return code === "doc_unsupported" || code === "doc_no_text" || code === "doc_encrypted" || code === "doc_unreadable" ? LIBRARY_ERROR_TEXT[code] : null;
}

export async function readDocText(
  deps: LibraryDeps,
  download: (path: string) => Promise<Res<Uint8Array>>,
  input: { id?: unknown },
  /** pdf·docx·pptx·xlsx 글자 뽑기(없으면 그 형식은 doc_unsupported) */
  extract?: (ext: string, bytes: Uint8Array) => Promise<{ ok: true; text: string } | { ok: false; reason: string }>,
): Promise<{ ok: true; title: string; text: string } | Fail> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  const row = await readyRow(g, input?.id);
  if ("ok" in row) return row;
  if (row.deleted_at) return fail("not_found");
  if (!docUsable(row)) return fail("doc_unsupported");
  const rich = LIBRARY_DOC_RICH_EXTS.includes(row.ext);
  if (rich && !extract) return fail("doc_unsupported");
  const src = await download(row.storage_path);
  if (!src.ok) return fail("storage_error");
  if (!rich) return { ok: true, title: row.title, text: docText(src.data) };
  let r: { ok: true; text: string } | { ok: false; reason: string };
  try {
    r = await extract!(row.ext, src.data);
  } catch {
    r = { ok: false, reason: "unreadable" }; // 뽑기 쪽 예외가 화면 오류문·500으로 새지 않게(R2)
  }
  if (!r.ok) return fail(r.reason === "no_text" ? "doc_no_text" : r.reason === "encrypted" ? "doc_encrypted" : "doc_unreadable");
  const text = cleanDocText(r.text);
  return text ? { ok: true, title: row.title, text } : fail("doc_no_text");
}

// ── 묶음 D: 키트 그림 → 자료실에 보관(주인님 결정 2026-12-07, 키트 → 자료실 비공개 복사, 900MiB 안) ──
/** 키트 그림 주소에서 보관함·경로를 읽는다. 내 계정 폴더(<본인>/…)의 jpg·png·webp만, 경로 조각은 안전한 글자만. */
export function parseKitImageUrl(
  url: unknown,
  publicPrefix: (bucket: string) => string,
  userId: string,
): { target: LibraryKitTarget; bucket: string; path: string; ext: string; name: string } | null {
  if (typeof url !== "string" || url.length > 2000) return null;
  const clean = url.split("#")[0]!.split("?")[0]!;
  for (const target of Object.keys(LIBRARY_KIT_TARGETS) as LibraryKitTarget[]) {
    const { bucket } = LIBRARY_KIT_TARGETS[target];
    const prefix = publicPrefix(bucket);
    if (!clean.startsWith(prefix)) continue;
    // 조각으로 먼저 나눈 뒤 조각마다 푼다(%2F가 빗금이 되어 폴더를 바꾸지 못하게)
    let parts: string[];
    try {
      parts = clean.slice(prefix.length).split("/").map((p) => decodeURIComponent(p));
    } catch {
      return null;
    }
    const path = parts.join("/");
    if (parts.length < 2 || parts.length > 4 || parts[0] !== userId) return null;
    if (!parts.every((p) => /^[A-Za-z0-9._-]+$/.test(p) && p !== "." && p !== "..")) return null;
    const name = parts[parts.length - 1]!;
    const ext = extOf(name);
    if (!ext || !LIBRARY_KIT_EXTS.includes(ext)) return null;
    return { target, bucket, path, ext, name };
  }
  return null;
}

export type KitProbe = { width: number; height: number; thumb: Uint8Array | null };
export type KitKeeper = {
  publicPrefix(bucket: string): string;
  downloadKit(bucket: string, path: string): Promise<Res<Uint8Array>>;
  /** 자료실 보관함에 올림(service_role) */
  put(path: string, bytes: Uint8Array, mime: string): Promise<Res<true>>;
  /** 그림 크기와 미리보기(긴 변 480 WebP, 300KB 이하). 못 읽는 파일이면 null */
  probe(bytes: Uint8Array): Promise<KitProbe | null>;
};

/** 키트 그림 → 자료실(일반 칸, 제목 "<키트> 그림 날짜", 태그 <키트>). 용량은 DB 상한이 최종 판정. */
export async function keepFromKit(
  deps: LibraryDeps,
  kit: KitKeeper,
  input: { url?: unknown },
): Promise<{ ok: true; id: string; title: string } | Fail> {
  const g = await gate(deps);
  if ("ok" in g) return g;
  const src = parseKitImageUrl(input?.url, kit.publicPrefix, g.userId);
  if (!src) return fail("invalid_input");
  const dl = await kit.downloadKit(src.bucket, src.path);
  if (!dl.ok) return fail("storage_error");
  const size = dl.data.byteLength;
  if (size < 1) return fail("upload_missing");
  if (size > LIBRARY_MAX_FILE_BYTES) return fail("too_large");
  const probe = await kit.probe(dl.data);
  if (!probe) return fail("kit_unsupported");

  const label = LIBRARY_KIT_TARGETS[src.target].label;
  const day = deps.now().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
  const title = `${label} 그림 ${day}`;
  const id = deps.newId();
  const type = LIBRARY_TYPES[src.ext]!;
  const storagePath = `${id}.${src.ext}`;
  const ins = await g.repo.insertPending({
    id, section: "general", ref_kind: null, title, original_name: src.name, ext: src.ext, kind: type.kind, mime_type: type.mime,
    byte_size: size, storage_path: storagePath, uploaded_by: g.userId,
  });
  if (!ins.ok) return fail(codeOfDbError(ins.error));
  const up = await kit.put(storagePath, dl.data, type.mime);
  if (!up.ok) {
    await g.repo.remove(id);
    return fail("storage_error");
  }
  let hasThumb = false;
  if (probe.thumb && probe.thumb.byteLength >= 1 && probe.thumb.byteLength <= LIBRARY_THUMB_MAX_BYTES) {
    hasThumb = (await kit.put(thumbPath(id), probe.thumb, "image/webp")).ok;
  }
  const u = await g.repo.update(id, { status: "ready", width: probe.width, height: probe.height, has_thumb: hasThumb, tags: [label] });
  if (!u.ok || !u.data) {
    await g.storage.remove([storagePath, thumbPath(id)]);
    await g.repo.remove(id);
    return fail(u.ok ? "not_found" : codeOfDbError(u.error));
  }
  return { ok: true, id, title };
}
