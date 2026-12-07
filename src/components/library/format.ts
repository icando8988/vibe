import { LIBRARY_FORMATS, LIBRARY_MAX_BATCH_BYTES, LIBRARY_MAX_FILE_BYTES, LIBRARY_MAX_FILES_PER_BATCH, LIBRARY_PREVIEWABLE_EXTS, LIBRARY_TYPES, formatOfKind, type LibraryFormat, type LibraryKind, type LibraryRefKind, type LibrarySort, type LibraryTab } from "@/server/library/core";

/** 자료실 화면 공용 표기(주인님 12-06 승인 시안 DESIGN-LIBRARY-UI-ON-EBEEA96E). 서버 규칙은 Backend core가 기준이고, 여기 값은 화면 안내·미리 거르기용이다. */
export const TAB_OPTIONS: readonly { key: LibraryTab; label: string }[] = [
  { key: "all", label: "전체" },
  { key: "general", label: "일반" },
  { key: "reference", label: "레퍼런스" },
  { key: "trash", label: "휴지통" },
];
export const REF_KIND_OPTIONS: readonly { key: LibraryRefKind; label: string }[] = [
  { key: "map", label: "지도" },
  { key: "trip_photo", label: "여행 사진" },
  { key: "document", label: "문서" },
  { key: "other", label: "기타" },
];
export const SORT_OPTIONS: readonly { key: LibrarySort; label: string }[] = [
  { key: "latest", label: "최신 순" },
  { key: "name", label: "이름 순" },
  { key: "size", label: "크기 순" },
  { key: "type", label: "형식 순" },
];
/** 형식 분류(주인님 확정 순서: 이미지 / 음악 / 영상 / 문서 / 파일). 앞의 '전체'는 거르기 없음. */
export const FORMAT_LABEL: Record<LibraryFormat, string> = { image: "이미지", audio: "음악", video: "영상", document: "문서", file: "파일" };
export const FORMAT_OPTIONS: readonly { key: LibraryFormat; label: string }[] = LIBRARY_FORMATS.map((key) => ({ key, label: FORMAT_LABEL[key] }));
export const KIND_LABEL: Record<LibraryKind, string> = { image: "이미지", audio: "음악", video: "영상", document: "문서", map: "지도", archive: "압축" };
export const KIND_MARK: Record<LibraryKind, string> = { image: "▧", audio: "♪", video: "▶", document: "≡", map: "⌖", archive: "▣" };

/** 화면에서 미리 거르는 값: Backend core 값을 그대로 쓴다(같은 규칙은 한 곳에만). 최종 판정은 서버. */
export const LIBRARY_MAX_FILES = LIBRARY_MAX_FILES_PER_BATCH;
export const LIBRARY_MAX_BYTES = LIBRARY_MAX_FILE_BYTES;
export const LIBRARY_MAX_BATCH = LIBRARY_MAX_BATCH_BYTES;
/** 안내 문구용: 형식 분류별 확장자(분류 순서 → core LIBRARY_TYPES 순서) */
export const LIBRARY_ALLOWED: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  LIBRARY_FORMATS.map((fmt) => [FORMAT_LABEL[fmt], Object.entries(LIBRARY_TYPES).filter(([, t]) => formatOfKind(t.kind) === fmt).map(([ext]) => ext)] as const).filter(([, exts]) => exts.length > 0),
);
export const LIBRARY_ALLOWED_EXT: readonly string[] = Object.keys(LIBRARY_TYPES);
/** 브라우저가 미리보기(긴 변 480px webp)를 만들 수 있는 그림 */
export const THUMB_EXT: readonly string[] = LIBRARY_PREVIEWABLE_EXTS;

export function extOf(name: string) {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(i + 1).toLowerCase() : "";
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  const mb = n / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

const dateFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const parts = (f: Intl.DateTimeFormat, iso: string) => Object.fromEntries(f.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
/** 2026-12-06 (서울 시간) */
export function formatDate(iso: string) {
  const p = parts(dateFmt, iso);
  return `${p.year}-${p.month}-${p.day}`;
}
/** 2026-12-06 09:02 (서울 시간) */
export function formatDateTime(iso: string) {
  const p = parts(timeFmt, iso);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
/** 휴지통 자동 삭제까지 남은 날(올림, 0 이하면 0) */
export function daysLeft(purgeAt: string, now = Date.now()) {
  return Math.max(0, Math.ceil((new Date(purgeAt).getTime() - now) / 86_400_000));
}
