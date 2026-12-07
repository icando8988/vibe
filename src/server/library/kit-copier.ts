/**
 * 자료실 → 키트 복사의 실제 연결(server-only). 흐름·본인 확인은 core.ts copyToKit.
 * 변환은 키트가 원래 무료 사진을 저장하던 방식과 같게:
 *   인스타(피드는 JPEG만 게시됨)·쓰레드(JPEG·PNG만)·블로그 → JPEG, 긴 변 1440px 이하, 품질 90
 *   카드뉴스 배경 → 키트의 optimizeBackground(WebP 폭 1620px)
 */
import "server-only";
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { optimizeBackground } from "@/server/kit-instagram/lib/cardnews/ai/imageOptimize";
import { LIBRARY_BUCKET, type KitCopier, type KitImage, type KitKeeper, type KitProbe, type LibraryKitTarget } from "./core";

export async function convertForKit(target: LibraryKitTarget, bytes: Uint8Array, mime: string): Promise<KitImage | null> {
  try {
    const buf = Buffer.from(bytes);
    if (target === "cardnews") {
      await sharp(buf).metadata(); // 못 읽는 파일이면 여기서 걸러 원본을 그대로 올리지 않는다
      const o = await optimizeBackground(buf, mime);
      return { bytes: o.bytes, mime: o.mime, ext: o.ext };
    }
    const out = await sharp(buf).rotate().resize({ width: 1440, height: 1440, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
    return { bytes: out, mime: "image/jpeg", ext: "jpg" };
  } catch {
    return null;
  }
}

export function makeKitCopier(service: SupabaseClient): KitCopier {
  return {
    async download(path) {
      const r = await service.storage.from(LIBRARY_BUCKET).download(path);
      if (r.error || !r.data) return { ok: false, error: { message: r.error?.message } };
      return { ok: true, data: new Uint8Array(await r.data.arrayBuffer()) };
    },
    convert: convertForKit,
    async upload(bucket, path, img) {
      const r = await service.storage.from(bucket).upload(path, img.bytes, { contentType: img.mime, upsert: false });
      return r.error ? { ok: false, error: { message: r.error.message } } : { ok: true, data: true };
    },
    publicUrl(bucket, path) {
      return service.storage.from(bucket).getPublicUrl(path).data.publicUrl;
    },
  };
}

/** 그림 크기 + 자료실 미리보기(올리기 화면 makeThumb와 같게 긴 변 480·WebP 0.8, 300KB 넘으면 없음) */
export async function probeKitImage(bytes: Uint8Array): Promise<KitProbe | null> {
  try {
    const buf = Buffer.from(bytes);
    const meta = await sharp(buf).rotate().metadata();
    const turned = (meta.orientation ?? 1) >= 5; // EXIF 90°·270°면 가로·세로가 바뀜
    const width = (turned ? meta.height : meta.width) ?? 0;
    const height = (turned ? meta.width : meta.height) ?? 0;
    if (width < 1 || height < 1) return null;
    const t = await sharp(buf).rotate().resize({ width: 480, height: 480, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    return { width, height, thumb: t.byteLength <= 300 * 1024 ? new Uint8Array(t) : null };
  } catch {
    return null;
  }
}

/** 키트 그림 → 자료실 보관의 실제 연결(service_role). 흐름·본인 확인은 core.keepFromKit */
export function makeKitKeeper(service: SupabaseClient): KitKeeper {
  return {
    publicPrefix(bucket) {
      const u = service.storage.from(bucket).getPublicUrl("x").data.publicUrl;
      return u.slice(0, -1);
    },
    async downloadKit(bucket, path) {
      const r = await service.storage.from(bucket).download(path);
      if (r.error || !r.data) return { ok: false, error: { message: r.error?.message } };
      return { ok: true, data: new Uint8Array(await r.data.arrayBuffer()) };
    },
    async put(path, bytes, mime) {
      const r = await service.storage.from(LIBRARY_BUCKET).upload(path, bytes, { contentType: mime, upsert: false });
      return r.error ? { ok: false, error: { message: r.error.message } } : { ok: true, data: true };
    },
    probe: probeKitImage,
  };
}
