/**
 * 공통 원문 사진 복사용 보관함 연결(순수, 시험 대상). 실제 Supabase 연결은 service.ts.
 * - 사이트 보관함만: 허브(publish-hub, 비공개)와 키트 공개 버킷 세 개(KIT_IMAGE_BUCKETS)만 읽고 쓴다. 다른 버킷·이상한 경로는 부르지 않는다.
 * - 키트 사진은 인터넷 주소로 내려받지 않는다. 우리 Supabase 공개 주소만 받아 버킷·경로로 바꾼 뒤 보관함에서 직접 읽는다(다른 사이트 주소 호출 없음).
 * - 쓰기 경로는 소유 경로만: 허브는 hub/<32hex>.<확장자>, 키트 버킷은 hub-copy/<주인 번호>/<32hex>.<확장자>.
 * - 일시 오류는 다시 시도(최대 3번, 짧게 기다림). 없는 파일(404)은 다시 시도하지 않고 바로 없음. 덮어쓰기는 하지 않는다(같은 이름이 생기면 위 단계가 바이트를 대조).
 */
import { KIT_IMAGE_BUCKETS, kitObjectFromUrl, type CommonSourceDeps, type StoredFile } from "./common-source";
import type { HubRpc } from "./core";
import { HUB_IMAGE_MAX_BYTES } from "./images";

/** 허브 원본 보관함(비공개). worker-service.ts의 HUB_IMAGE_BUCKET과 같은 값(server-only 파일이라 여기서 다시 적음). */
const HUB_IMAGE_BUCKET = "publish-hub";

export type BucketApi = {
  download: (path: string) => PromiseLike<{ data: { size: number; arrayBuffer(): Promise<ArrayBuffer> } | null; error: unknown }>;
  upload: (path: string, body: Uint8Array, opts: { upsert: false; contentType: string }) => PromiseLike<{ error: unknown }>;
};
export type StorageWiring = {
  getClient: () => HubRpc | null;
  /** 우리 Supabase 주소 앞부분(https://<project>.supabase.co) */
  origin: () => string | null;
  bucket: (name: string) => BucketApi | null;
  sleep?: (ms: number) => Promise<void>;
  attempts?: number;
};

const KIT_BUCKETS = Object.values(KIT_IMAGE_BUCKETS);
const HUB_PATH = /^hub\/[0-9a-f]{32}\.(jpg|png|webp|gif)$/;
const COPY_PATH = /^hub-copy\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{32}\.(jpg|png|webp|gif)$/;
const SAFE_PATH = /^[A-Za-z0-9][A-Za-z0-9_./-]*$/;

/** 읽기 허용: 허브 경로 또는 키트 버킷의 안전한 경로 */
export function canRead(bucket: string, path: string): boolean {
  if (typeof path !== "string" || path.length > 600 || !SAFE_PATH.test(path) || /(^|\/)\.\.?(\/|$)/.test(path)) return false;
  if (bucket === HUB_IMAGE_BUCKET) return HUB_PATH.test(path);
  return KIT_BUCKETS.includes(bucket);
}
/** 쓰기 허용: 허브 이름 규칙 또는 키트 버킷의 hub-copy/<주인>/ 아래 */
export function canWrite(bucket: string, path: string): boolean {
  if (bucket === HUB_IMAGE_BUCKET) return HUB_PATH.test(path);
  return KIT_BUCKETS.includes(bucket) && COPY_PATH.test(path);
}

function isNotFound(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const o = e as { status?: unknown; statusCode?: unknown; message?: unknown };
  return o.status === 404 || o.statusCode === 404 || o.statusCode === "404" || (typeof o.message === "string" && /not.?found/i.test(o.message));
}
function isDuplicate(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const o = e as { status?: unknown; statusCode?: unknown; message?: unknown };
  return o.status === 409 || o.statusCode === 409 || o.statusCode === "409" || (typeof o.message === "string" && /already exists|duplicate/i.test(o.message));
}

export function buildCommonSourceStorage(w: StorageWiring): CommonSourceDeps {
  const tries = Math.max(1, Math.min(5, w.attempts ?? 3));
  const sleep = w.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  /** 있으면 바이트, 없으면 null(다시 시도 안 함), 일시 오류는 다시 시도 뒤 null */
  async function read(bucket: string, path: string): Promise<StoredFile | null> {
    if (!canRead(bucket, path)) return null;
    const b = w.bucket(bucket);
    if (!b) return null;
    for (let k = 0; k < tries; k++) {
      if (k > 0) await sleep(200 * k);
      try {
        const r = await b.download(path);
        if (r.error) {
          if (isNotFound(r.error)) return null;
          continue;
        }
        if (!r.data || r.data.size === 0 || r.data.size > HUB_IMAGE_MAX_BYTES) return null;
        return { bytes: new Uint8Array(await r.data.arrayBuffer()) };
      } catch {
        /* 다시 시도 */
      }
    }
    return null;
  }

  return {
    getClient: w.getClient,
    storageOrigin: () => {
      const o = w.origin();
      return typeof o === "string" && /^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(o.replace(/\/+$/, "")) ? o.replace(/\/+$/, "") : null;
    },
    // 키트 공개 주소 → 우리 버킷·경로로만 바꿔 보관함에서 읽기
    download: async (url) => {
      const origin = w.origin();
      const at = origin ? kitObjectFromUrl(origin, url) : null;
      if (!at) return null;
      const got = await read(at.bucket, at.path);
      return got ? got.bytes : null;
    },
    read,
    write: async (bucket, path, bytes, contentType) => {
      if (!canWrite(bucket, path) || !/^image\/(jpeg|png|webp|gif)$/.test(contentType) || bytes.length === 0 || bytes.length > HUB_IMAGE_MAX_BYTES) return false;
      const b = w.bucket(bucket);
      if (!b) return false;
      for (let k = 0; k < tries; k++) {
        if (k > 0) await sleep(200 * k);
        try {
          const r = await b.upload(path, bytes, { upsert: false, contentType });
          if (!r.error) return true;
          // 앞 시도가 실제로는 올라갔을 수 있다: 같은 이름이면 실패로 돌려주고, 위 단계(placeOnce)가 같은 요청 다시 시도 때 바이트를 대조한다
          if (isDuplicate(r.error)) return false;
        } catch {
          /* 다시 시도 */
        }
      }
      return false;
    },
  };
}
