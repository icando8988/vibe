/**
 * 공통 원문 사진 복사(순수 의존성 주입, 시험 대상). 계약: .ai/results/BE-COMMON-SOURCE-CONTRACT-215D697-CC-BACKEND-01.md(R3)
 *
 * 키트 글 → 원문(captureKitPostToSource)
 *   1. 키트 사진 주소 목록은 DB가 키트 글 행에서 읽어 준다(publish_hub_get_kit_post_images). 화면에서 받지 않는다.
 *   2. 목록 순서대로 내려받아 형식(앞 바이트)·크기·sha256을 재고, 허브 보관함 `hub/<md5(요청 키:순번)>.<확장자>`에 둔다.
 *      이미 그 이름이 있으면(앞 시도에서 복사됨) 바이트를 읽어 sha256·크기가 같을 때만 건너뛴다. 다르면 IMAGE_CHANGED로 멈춘다(덮지 않음, DB 호출 0).
 *   3. 모두 복사된 뒤 한 번만 DB 저장(publish_hub_capture_kit_post). DB가 키트 행의 사진 목록·이름 규칙·보관함 크기를 다시 대조한다.
 *   - 복사 도중·DB 저장 실패: 같은 요청 키로 다시 부르면 복사된 것은 건너뛰고 이어서 한다.
 *   - 더 이상 재시도하지 않은 복사본: 어디에도 안 쓰이는 hub/ 이름이라 매일 사진 정리가 최소 나이 뒤 지운다.
 *
 * 원문 → 키트 글(createKitPostFromSource)
 *   원문 사진 중 고른 번호(imageChoice)만, 고른 순서대로 그 키트 보관함 `hub-copy/<주인 번호>/<md5(요청 키:순번)>.<확장자>`에 복사한 뒤 DB 저장.
 *   네이버블로그는 고른 번호가 원문 순서(오름차순)여야 한다(화면 체크 상자도 원문 순서로 보냄).
 *   복사 전에 사본 등록표(publish_hub_register_kit_copy)에 주인·원본·sha256·크기를 먼저 적는다(등록 안 된 사본은 정리 후보가 아님).
 *   같은 이름이 있으면 같은 바이트일 때만 건너뛴다.
 *
 * 네이버·티스토리 초안 발행(ensureBlogImageCopy)
 *   허브 사진을 blog-post-images `hub-copy/<주인 번호>/<md5(허브 경로)>.<확장자>`에 복사(같은 원본은 같은 사본, 두 채널이 같이 씀)하고 공개 주소를 돌려준다.
 */
import { createHash } from "node:crypto";
import { sanitizeBody } from "@/kits/wp/lib/draft/sanitize";
import type { HubRpc } from "./core";
import { HUB_IMAGE_MAX_BYTES, HUB_IMAGE_TYPES, isHubImagePath } from "./images";

export const COMMON_SOURCE_RPC = Object.freeze({
  kitImages: "publish_hub_get_kit_post_images",
  capture: "publish_hub_capture_kit_post",
  getSource: "publish_hub_get_source",
  createKitPost: "publish_hub_create_kit_post",
  registerCopy: "publish_hub_register_kit_copy",
});
export const BLOG_COPY_BUCKET = "blog-post-images";
export type KitChannel = "threads" | "instagram" | "naver_blog" | "wordpress";
export const KIT_IMAGE_BUCKETS: Readonly<Record<KitChannel, string>> = Object.freeze({
  threads: "post-images",
  instagram: "insta-post-images",
  naver_blog: "blog-post-images",
  wordpress: "wba-images",
});
const KIT_CHANNELS = Object.keys(KIT_IMAGE_BUCKETS) as KitChannel[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KIT_POST_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type StoredFile = { bytes: Uint8Array };
export type CommonSourceDeps = {
  getClient: () => HubRpc | null;
  /** Supabase 공개 주소의 앞부분(https://<project>.supabase.co). 이 앞부분 + 키트 버킷 주소만 내려받는다. */
  storageOrigin: () => string | null;
  /** 키트 보관함 공개 주소 → 바이트(없거나 실패면 null) */
  download: (url: string) => Promise<Uint8Array | null>;
  /** 허브·키트 보관함 읽기(없으면 null) */
  read: (bucket: string, path: string) => Promise<StoredFile | null>;
  /** 새로 쓰기(덮어쓰기 없음). 성공 true */
  write: (bucket: string, path: string, bytes: Uint8Array, contentType: string) => Promise<boolean>;
};
const publicUrl = (origin: string, bucket: string, path: string) => `${origin.replace(/\/+$/, "")}/storage/v1/object/public/${bucket}/${path}`;

export type CommonSourceFail = { ok: false; code: string; message: string; supportedPath?: "hub_target" };
const fail = (code: string, message: string): CommonSourceFail => ({ ok: false, code, message });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

/** 앞 바이트로 형식 판정(이름·머리글은 믿지 않음) */
export function sniffImageType(b: Uint8Array): keyof typeof HUB_IMAGE_TYPES | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return "image/gif";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

/** 요청 키 k의 n번째(1부터) 사진의 허브 이름(DB 규칙과 같음) */
export const hubCopyPath = (requestKey: string, n: number, ext: string) => `hub/${md5(`${requestKey}:${n}`)}.${ext}`;
export const kitCopyPath = (ownerId: string, requestKey: string, n: number, ext: string) => `hub-copy/${ownerId}/${md5(`${requestKey}:${n}`)}.${ext}`;
export const blogCopyPath = (ownerId: string, hubPath: string, ext: string) => `hub-copy/${ownerId}/${md5(hubPath)}.${ext}`;

/** 우리 Supabase의 그 키트 버킷 공개 주소인지(다른 곳 주소는 내려받지 않음) */
export function kitObjectFromUrl(origin: string, url: unknown): { bucket: string; path: string } | null {
  if (typeof url !== "string" || url.length > 600) return null;
  const prefix = `${origin.replace(/\/+$/, "")}/storage/v1/object/public/`;
  if (!url.startsWith(prefix)) return null;
  const rest = url.slice(prefix.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const bucket = rest.slice(0, slash);
  const path = rest.slice(slash + 1);
  if (!Object.values(KIT_IMAGE_BUCKETS).includes(bucket)) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9_./-]*$/.test(path) || /(^|\/)\.\.?(\/|$)/.test(path)) return null;
  return { bucket, path };
}

async function rpc(client: HubRpc, fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> {
  try {
    return await client.rpc(fn, args);
  } catch (e) {
    return { data: null, error: e };
  }
}
/** DB 함수 결과: {ok:false, code, message}는 그대로, 오류면 DB_ERROR */
function dbResult(r: { data: unknown; error: unknown }): Record<string, unknown> | CommonSourceFail {
  // 42501 = 승인 관리자 아님(DB가 다시 확인)
  if (isObj(r.error) && r.error.code === "42501") return fail("DENIED", "승인된 관리자만 할 수 있습니다.");
  if (r.error || !isObj(r.data)) return fail("DB_ERROR", "저장하지 못했습니다. 같은 요청으로 다시 해 주세요.");
  if (r.data.ok !== true) return fail(typeof r.data.code === "string" ? r.data.code : "DB_ERROR", typeof r.data.message === "string" ? r.data.message : "저장하지 못했습니다.");
  return r.data;
}
const isFail = (v: unknown): v is CommonSourceFail => isObj(v) && v.ok === false;

/** 같은 이름이 있으면 같은 바이트일 때만 건너뜀, 없으면 쓰기 */
async function placeOnce(deps: Pick<CommonSourceDeps, "read" | "write">, bucket: string, path: string, bytes: Uint8Array, type: string, hash: string): Promise<CommonSourceFail | null> {
  const have = await deps.read(bucket, path);
  if (have) {
    if (have.bytes.length !== bytes.length || sha256(have.bytes) !== hash) return fail("IMAGE_CHANGED", "앞 시도 뒤 사진이 바뀌었습니다. 새 요청으로 다시 해 주세요.");
    return null;
  }
  if (await deps.write(bucket, path, bytes, type)) return null;
  // 쓰기 실패: 앞 시도가 실제로는 올라갔을 수 있어 한 번 다시 읽어 같은 바이트면 이어 간다
  const again = await deps.read(bucket, path);
  if (again && again.bytes.length === bytes.length && sha256(again.bytes) === hash) return null;
  return fail("IMAGE_IMPORT_FAILED", "사진을 옮기지 못했습니다. 같은 요청으로 다시 해 주세요.");
}

/** 복사 전 등록(같은 내용 재등록은 ok, 다르면 COPY_CONFLICT) */
async function registerCopy(
  client: HubRpc,
  a: { ownerId: string; bucket: string; path: string; purpose: "kit_post" | "blog"; sourcePath: string; sha256: string; size: number; requestKey: string | null },
): Promise<CommonSourceFail | null> {
  const r = dbResult(
    await rpc(client, COMMON_SOURCE_RPC.registerCopy, {
      p_owner_id: a.ownerId, p_bucket: a.bucket, p_path: a.path, p_purpose: a.purpose, p_source_path: a.sourcePath, p_sha256: a.sha256, p_size: a.size, p_request_key: a.requestKey,
    }),
  );
  return isFail(r) ? r : null;
}

/** 네이버·티스토리 발행용 공개 사본 주소. 실패면 실패 이유(조용히 빼지 않게 부르는 쪽이 멈춤). */
export async function ensureBlogImageCopy(deps: Omit<CommonSourceDeps, "download">, input: { ownerId: string; hubPath: unknown }): Promise<{ ok: true; url: string } | CommonSourceFail> {
  if (!UUID.test(input.ownerId)) return fail("INVALID_INPUT", "주인 번호가 올바르지 않습니다.");
  if (!isHubImagePath(input.hubPath)) return fail("IMAGE_SOURCE_UNSUPPORTED", "허브 사진 경로가 아닙니다.");
  const client = deps.getClient();
  const origin = deps.storageOrigin();
  if (!client || !origin) return fail("NOT_CONFIGURED", "저장소가 준비되지 않았습니다.");
  const have = await deps.read("publish-hub", input.hubPath);
  if (!have) return fail("IMAGE_IMPORT_FAILED", "원문 사진이 보관함에 없습니다. 원문 사진을 다시 올려 주세요.");
  const type = sniffImageType(have.bytes);
  if (!type) return fail("IMAGE_SOURCE_UNSUPPORTED", "원문 사진 형식을 알 수 없습니다.");
  const hash = sha256(have.bytes);
  const path = blogCopyPath(input.ownerId, input.hubPath, HUB_IMAGE_TYPES[type]);
  const reg = await registerCopy(client, { ownerId: input.ownerId, bucket: BLOG_COPY_BUCKET, path, purpose: "blog", sourcePath: input.hubPath, sha256: hash, size: have.bytes.length, requestKey: null });
  if (reg) return reg;
  const placed = await placeOnce(deps, BLOG_COPY_BUCKET, path, have.bytes, type, hash);
  if (placed) return placed;
  return { ok: true, url: publicUrl(origin, BLOG_COPY_BUCKET, path) };
}

export async function captureKitPostToSource(
  deps: CommonSourceDeps,
  input: { actorId: string; channel: unknown; kitPostId: unknown; requestKey: unknown },
): Promise<{ ok: true; item: Record<string, unknown>; replayed: boolean } | CommonSourceFail> {
  if (!KIT_CHANNELS.includes(input.channel as KitChannel)) return fail("INVALID_INPUT", "키트 채널이 올바르지 않습니다.");
  if (typeof input.kitPostId !== "string" || !KIT_POST_ID.test(input.kitPostId)) return fail("INVALID_INPUT", "키트 글 번호가 올바르지 않습니다.");
  if (typeof input.requestKey !== "string" || !UUID.test(input.requestKey)) return fail("INVALID_INPUT", "요청 키가 올바르지 않습니다.");
  const client = deps.getClient();
  const origin = deps.storageOrigin();
  if (!client || !origin) return fail("NOT_CONFIGURED", "저장소가 준비되지 않았습니다.");
  const channel = input.channel as KitChannel;
  const listed = dbResult(await rpc(client, COMMON_SOURCE_RPC.kitImages, { p_actor_id: input.actorId, p_channel: channel, p_kit_post_id: input.kitPostId }));
  if (isFail(listed)) return listed;
  const urls = Array.isArray(listed.image_urls) ? listed.image_urls : null;
  if (!urls || urls.length > 10) return fail("IMAGE_LIMIT", "사진은 10장까지입니다.");
  const source: { source_url: string; path: string; sha256: string; size: number }[] = [];
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    const object = kitObjectFromUrl(origin, url);
    if (!object || (channel === "wordpress" && (object.bucket !== KIT_IMAGE_BUCKETS.wordpress
      || ![input.actorId + "/", "hub-copy/" + input.actorId + "/"].some(prefix => object.path.startsWith(prefix))))) {
      return fail("IMAGE_SOURCE_UNSUPPORTED", "키트 보관함 사진이 아니라 옮길 수 없습니다.");
    }
    const bytes = await deps.download(url as string);
    if (!bytes) return fail("IMAGE_IMPORT_FAILED", "키트 사진을 내려받지 못했습니다. 같은 요청으로 다시 해 주세요.");
    if (bytes.length === 0 || bytes.length > HUB_IMAGE_MAX_BYTES) return fail("IMAGE_SOURCE_UNSUPPORTED", "사진은 10MB 이하만 옮길 수 있습니다.");
    const type = sniffImageType(bytes);
    if (!type) return fail("IMAGE_SOURCE_UNSUPPORTED", "사진은 JPG·PNG·WEBP·GIF만 옮길 수 있습니다.");
    const hash = sha256(bytes);
    const path = hubCopyPath(input.requestKey, i + 1, HUB_IMAGE_TYPES[type]);
    if (!isHubImagePath(path)) return fail("INVALID_INPUT", "사진 경로를 만들지 못했습니다.");
    const placed = await placeOnce(deps, "publish-hub", path, bytes, type, hash);
    if (placed) return placed;
    source.push({ source_url: url as string, path, sha256: hash, size: bytes.length });
  }
  const saved = dbResult(
    await rpc(client, COMMON_SOURCE_RPC.capture, { p_actor_id: input.actorId, p_channel: channel, p_kit_post_id: input.kitPostId, p_request_key: input.requestKey, p_source_images: source }),
  );
  if (isFail(saved)) return saved;
  // 모양 확인은 부르는 쪽(source-api)이 한다: 빈 원문·억지 false로 바꾸지 않고 그대로 넘긴다
  return { ok: true, item: isObj(saved.item) ? saved.item : {}, replayed: saved.replayed as boolean };
}

export async function createKitPostFromSource(
  deps: CommonSourceDeps,
  input: { actorId: string; itemId: unknown; version: unknown; channel: unknown; requestKey: unknown; imageChoice: unknown },
): Promise<{ ok: true; kitPostId: string; replayed: boolean } | CommonSourceFail> {
  if (!KIT_CHANNELS.includes(input.channel as KitChannel)) return fail("INVALID_INPUT", "키트 채널이 올바르지 않습니다.");
  if (typeof input.itemId !== "string" || !UUID.test(input.itemId)) return fail("INVALID_INPUT", "원문 번호가 올바르지 않습니다.");
  if (typeof input.version !== "number" || !Number.isInteger(input.version) || input.version < 1) return fail("INVALID_INPUT", "원문 버전이 올바르지 않습니다.");
  if (typeof input.requestKey !== "string" || !UUID.test(input.requestKey)) return fail("INVALID_INPUT", "요청 키가 올바르지 않습니다.");
  const choice = input.imageChoice;
  if (choice !== null && (!Array.isArray(choice) || choice.length > 10 || !choice.every((c) => Number.isInteger(c) && (c as number) >= 0))) {
    return fail("INVALID_INPUT", "고른 사진 번호가 올바르지 않습니다.");
  }
  // 네이버블로그: 넣는 순서 = 원문 순서(번호 오름차순). 화면 체크 상자도 원문 순서로 보낸다.
  if ((input.channel === "naver_blog" || input.channel === "wordpress") && Array.isArray(choice) && choice.some((c, i) => i > 0 && (c as number) <= (choice[i - 1] as number))) {
    return fail("INVALID_INPUT", "블로그 사진은 원문 순서대로 보내 주세요.");
  }
  const client = deps.getClient();
  const origin = deps.storageOrigin();
  if (!client || !origin) return fail("NOT_CONFIGURED", "저장소가 준비되지 않았습니다.");
  const channel = input.channel as KitChannel;
  const bucket = KIT_IMAGE_BUCKETS[channel];
  const urls: string[] = [];
  let wordpressHtml: string | undefined;
  const imageChoice = Array.isArray(choice) ? choice : [];
  if (channel === "wordpress" || imageChoice.length > 0) {
    const src = dbResult(await rpc(client, COMMON_SOURCE_RPC.getSource, { p_actor_id: input.actorId, p_item_id: input.itemId, p_version: input.version }));
    if (isFail(src)) return src;
    const content = isObj(src.content) ? src.content : {};
    if (channel === "wordpress") {
      if (typeof content.body_html !== "string") return fail("DB_ERROR", "원문 본문을 읽지 못했습니다.");
      wordpressHtml = sanitizeBody(content.body_html);
    }
    const images = Array.isArray(content.images) ? content.images : [];
    for (let k = 0; k < imageChoice.length; k++) {
      const img = images[imageChoice[k] as number];
      const path = isObj(img) ? img.path : null;
      // 번호 밖·중복·한도는 DB가 고정 오류로 거절한다. 여기서는 복사할 수 있는 것만 복사하고 DB에 맡긴다.
      if (!isHubImagePath(path)) break;
      const have = await deps.read("publish-hub", path);
      if (!have) return fail("IMAGE_IMPORT_FAILED", "원문 사진이 보관함에 없습니다. 원문 사진을 다시 올려 주세요.");
      const type = sniffImageType(have.bytes);
      if (!type) return fail("IMAGE_SOURCE_UNSUPPORTED", "원문 사진 형식을 알 수 없습니다.");
      const target = kitCopyPath(input.actorId, input.requestKey, k + 1, HUB_IMAGE_TYPES[type]);
      const hash = sha256(have.bytes);
      const reg = await registerCopy(client, { ownerId: input.actorId, bucket, path: target, purpose: "kit_post", sourcePath: path, sha256: hash, size: have.bytes.length, requestKey: input.requestKey });
      if (reg) return reg;
      const placed = await placeOnce(deps, bucket, target, have.bytes, type, hash);
      if (placed) return placed;
      urls.push(publicUrl(origin, bucket, target));
    }
  }
  const saved = dbResult(
    await rpc(client, COMMON_SOURCE_RPC.createKitPost, {
      p_actor_id: input.actorId, p_item_id: input.itemId, p_version: input.version, p_channel: channel, p_request_key: input.requestKey,
      p_image_choice: choice, p_image_urls: urls,
      ...(wordpressHtml === undefined ? {} : { p_wordpress_html: wordpressHtml }),
    }),
  );
  if (isFail(saved)) {
    // 인스타 키트 글은 한 장만. 여러 장은 기존 허브 인스타 초안(최대 10장 카드뉴스 발행)으로 안내한다.
    if (saved.code === "IMAGE_LIMIT" && channel === "instagram") {
      return { ...saved, message: "인스타 키트 글은 사진 한 장만 넣을 수 있습니다. 여러 장은 발행 허브의 인스타 초안으로 보내 주세요(원문 순서 그대로 최대 10장).", supportedPath: "hub_target" as const };
    }
    return saved;
  }
  return { ok: true, kitPostId: String(saved.kit_post_id ?? ""), replayed: saved.replayed === true };
}
