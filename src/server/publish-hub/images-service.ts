/**
 * 발행 허브 사진 배선(server-only). actorId는 부르는 쪽이 getViewer로 확인한 승인 관리자. 여기서도 설정 읽기로 다시 확인(DB가 판단).
 */
import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import * as core from "./core";
import { publishHubDeps } from "./service";
import { HUB_IMAGE_BUCKET } from "./worker-service";
import { prepareHubImageUpload as prepare, signHubImagePreviews as previews, type ImageDeps } from "./images";
import { getHubImageCleanup as getCleanup, runHubImageCleanup, setHubImageCleanupMode as setCleanupMode, type CleanupDeps } from "./image-cleanup";

const bucket = () => createSupabaseServiceClient()?.storage.from(HUB_IMAGE_BUCKET) ?? null;

const deps: ImageDeps = {
  isAdmin: async (actorId) => (await core.getSettings(publishHubDeps, { actorId })).ok,
  signUpload: async (path) => {
    const b = bucket();
    if (!b) return null;
    const r = await b.createSignedUploadUrl(path);
    return r.error || !r.data ? null : r.data.signedUrl;
  },
  signRead: async (paths, ttl) => {
    const b = bucket();
    if (!b) return paths.map(() => null);
    const r = await b.createSignedUrls(paths, ttl);
    if (r.error || !r.data) return paths.map(() => null);
    return r.data.map((x) => (x.error ? null : (x.signedUrl ?? null)));
  },
};

export const prepareHubImageUpload = (input: { actorId: string; contentType: unknown; size: unknown }) => prepare(deps, input);
export const signHubImagePreviews = (input: { actorId: string; paths: unknown }) => previews(deps, input);
export { HUB_IMAGE_MAX_BYTES, HUB_IMAGE_TYPES } from "./images";

// 사진 정리: 매일 정리 cron 단계와 관리자 설정(보기·바꾸기). 모드 기본값은 DB의 count, 바꾸는 길은 관리자 설정뿐.
const cleanupDeps: CleanupDeps = {
  getClient: publishHubDeps.getClient,
  remove: async (paths) => {
    const b = bucket();
    if (!b) return null;
    const r = await b.remove(paths);
    if (r.error || !Array.isArray(r.data)) return null;
    return r.data.map((x) => (typeof x?.name === "string" ? x.name : "")).filter(Boolean);
  },
  now: () => Date.now(),
};
export const cleanupHubImages = (opts: { deadlineAt: number }) => runHubImageCleanup(cleanupDeps, opts);
export const getHubImageCleanup = (input: { actorId: string }) => getCleanup(cleanupDeps, input);
export const setHubImageCleanupMode = (input: { actorId: string; mode: unknown; expectedVersion: unknown }) => setCleanupMode(cleanupDeps, input);
