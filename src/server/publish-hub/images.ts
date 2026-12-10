/**
 * 발행 허브 사진 올리기·미리보기(순수 의존성 주입, 시험 대상). 화면(H5)이 부른다.
 * - 보관함은 비공개. 올리기는 서버가 만든 서명 업로드 주소로만(유효 시간은 Supabase 고정 약 2시간, 바꿀 수 없음),
 *   미리보기는 10분 서명 주소로만(자료실과 같은 방식).
 * - 경로는 서버가 정한다: `hub/<무작위 번호>.<확장자>`. 이름·경로를 화면에서 받지 않는다.
 * - 형식은 jpeg·png·webp·gif, 10MB 이하(인스타 8MB 상한은 발행 전 검사에서 따로 안내할 일).
 * - 관리자 확인은 부르는 쪽(getViewer) + 여기서 한 번 더(DB가 판단하는 설정 읽기).
 */
import { randomUUID } from "node:crypto";

export const HUB_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const HUB_IMAGE_TYPES = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" } as const);
export type HubImageType = keyof typeof HUB_IMAGE_TYPES;
const PREVIEW_TTL_SECONDS = 600;
const HUB_PATH = /^hub\/[0-9a-f]{32}\.(jpg|png|webp|gif)$/;

export type ImageDeps = {
  isAdmin: (actorId: string) => Promise<boolean>;
  signUpload: (path: string) => Promise<string | null>;
  signRead: (paths: string[], ttlSeconds: number) => Promise<(string | null)[]>;
  newId?: () => string;
};

export type ImageOutcome<T> = { ok: true; data: T } | { ok: false; code: "DENIED" | "INVALID_INPUT" | "NOT_CONFIGURED"; message: string };
const fail = (code: "DENIED" | "INVALID_INPUT" | "NOT_CONFIGURED", message: string): ImageOutcome<never> => ({ ok: false, code, message });

export const isHubImagePath = (p: unknown): p is string => typeof p === "string" && HUB_PATH.test(p);

/** 올리기 준비: 형식·크기를 보고 서버가 경로를 정해 서명 업로드 주소를 준다. 화면은 이 주소로 바로 올린 뒤 경로를 원문 사진에 넣는다. */
export async function prepareHubImageUpload(deps: ImageDeps, input: { actorId: string; contentType: unknown; size: unknown }): Promise<ImageOutcome<{ path: string; signedUrl: string }>> {
  if (typeof input.contentType !== "string" || !Object.hasOwn(HUB_IMAGE_TYPES, input.contentType)) return fail("INVALID_INPUT", "사진은 JPG·PNG·WEBP·GIF만 올릴 수 있습니다.");
  if (typeof input.size !== "number" || !Number.isInteger(input.size) || input.size <= 0) return fail("INVALID_INPUT", "사진 크기를 알 수 없습니다.");
  if (input.size > HUB_IMAGE_MAX_BYTES) return fail("INVALID_INPUT", "사진은 10MB 이하만 올릴 수 있습니다.");
  if (!(await deps.isAdmin(input.actorId))) return fail("DENIED", "승인된 관리자만 사진을 올릴 수 있습니다.");
  const id = (deps.newId ?? (() => randomUUID().replace(/-/g, "")))();
  const path = `hub/${id}.${HUB_IMAGE_TYPES[input.contentType as HubImageType]}`;
  if (!isHubImagePath(path)) return fail("INVALID_INPUT", "사진 경로를 만들지 못했습니다.");
  const signedUrl = await deps.signUpload(path);
  if (!signedUrl || !signedUrl.startsWith("https://")) return fail("NOT_CONFIGURED", "사진 보관함이 준비되지 않았습니다. 잠시 뒤 다시 해 주세요.");
  return { ok: true, data: { path, signedUrl } };
}

/** 미리보기 주소(10분). 허브 경로가 아닌 것은 null. 최대 10장. */
export async function signHubImagePreviews(deps: ImageDeps, input: { actorId: string; paths: unknown }): Promise<ImageOutcome<(string | null)[]>> {
  if (!Array.isArray(input.paths) || input.paths.length > 10) return fail("INVALID_INPUT", "사진은 10장까지입니다.");
  if (!(await deps.isAdmin(input.actorId))) return fail("DENIED", "승인된 관리자만 볼 수 있습니다.");
  const valid = input.paths.map((p) => (isHubImagePath(p) ? p : null));
  const wanted = valid.filter((p): p is string => p !== null);
  const signed = wanted.length ? await deps.signRead(wanted, PREVIEW_TTL_SECONDS) : [];
  let i = 0;
  return { ok: true, data: valid.map((p) => (p === null ? null : (signed[i++] ?? null))) };
}
