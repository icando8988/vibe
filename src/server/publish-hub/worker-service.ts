/**
 * 발행 허브 H2·H3 배선(server-only). 발행기(worker.ts)에 실제 어댑터를 붙인다.
 * - 워드프레스: 허브 설정(publish_hub_read_settings) + 키 저장소의 응용 프로그램 비밀번호 + fetch(리디렉션 안 따름).
 * - 쓰레드·인스타·네이버: 키트가 내보낸 함수만(키트 안쪽 수정 없음). 연결 계정은 원문을 만든 관리자 것.
 * - 사진: 비공개 보관함 HUB_IMAGE_BUCKET의 경로 → 1시간 서명 주소(Meta가 내려받음) / 워드프레스는 바이트로 올림.
 * - 실제 게시는 스위치(전역 AND 플랫폼)가 켜져 있을 때만. 키트 게시 함수도 안에서 한 번 더 본다.
 */
import "server-only";
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import { loadKeyring } from "@/server/distribution/connections/crypto";
import { getServiceRpcClient } from "@/server/distribution/blog/service";
import { listConnections, readCredentialForWorker } from "@/server/distribution/connections/service";
import type { ActorResult } from "@/server/distribution/actor-core";
import { threadsPublishEnabled } from "@/kits/threads/lib/posts/publish-gate";
import { THREADS_PUBLISH_SCOPES } from "@/kits/threads/lib/threads/memberAccount";
import { isThreadsPublishNotSent, isThreadsPublishOutcomeUnknown, publishThreadsPost, THREADS_MIN_TIME_FOR_FINAL_PUBLISH_MS } from "@/kits/threads/lib/threads/client";
import { getInstaAccountForUser } from "@/server/kit-instagram/lib/instagram/memberAccount";
import { INSTAGRAM_PUBLISH_OFF_MESSAGE, isInstagramPublishOpen } from "@/server/kit-instagram/lib/instagram/publishSwitch";
import { graphBaseFor, isInstagramPublishOutcomeUnknown, publishInstagramCarousel, publishInstagramPost } from "@/server/kit-instagram/lib/instagram/client";
import { INSTAGRAM_CONTAINER_TIMEOUT_MS, INSTAGRAM_FINAL_PUBLISH_TIMEOUT_MS } from "@/server/kit-instagram/lib/instagram/publish";
import type { InstagramAuthMethod } from "@/server/kit-instagram/types/database.types";
import { isBlogPublishOpen } from "@/app/admin/automation/blog/_utils/publishSwitch";
import * as core from "./core";
import { BLOG_COPY_BUCKET, ensureBlogImageCopy } from "./common-source";
import { publishHubDeps } from "./service";
import { kitAdapters, tistoryAdapter, type KitPorts } from "./kit-adapters";
import { lookupHubPost, publishToWordpress, testConnection, type FetchLike, type WpConfig, type WpConnection, type WpDeps } from "./wordpress";
import { runBatch, runOnce, type Adapter, type RunOutcome, type TistoryHandoffRequest, type WorkerDeps } from "./worker";
import type { WordpressPreview } from "./transform";

/** 허브 사진 보관함(비공개). 만들기는 운영 SQL(화면 배정 때 함께). */
export const HUB_IMAGE_BUCKET = "publish-hub";
const SIGNED_URL_SECONDS = 3600;
const LEASE_SECONDS = 360; // 실행 한도(300초)보다 길게: 실행 중에 임대가 끝나 다른 실행이 줄을 다시 잡지 않게
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const INSTAGRAM_CAROUSEL_PER_IMAGE_MS = 8_000;

const nodeFetch: FetchLike = (url, init) => fetch(url, { ...init, body: init.body as BodyInit | undefined });

function storage() {
  return createSupabaseServiceClient()?.storage.from(HUB_IMAGE_BUCKET) ?? null;
}

const SAFE_PATH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,300}$/;

async function signedUrl(path: string): Promise<string | null> {
  if (!SAFE_PATH.test(path) || path.includes("..")) return null;
  const s = storage();
  if (!s) return null;
  const { data, error } = await s.createSignedUrl(path, SIGNED_URL_SECONDS);
  return !error && data?.signedUrl?.startsWith("https://") ? data.signedUrl : null;
}

async function loadImage(path: string): Promise<{ bytes: Uint8Array; contentType: string; filename: string } | null> {
  if (!SAFE_PATH.test(path) || path.includes("..")) return null;
  const s = storage();
  if (!s) return null;
  const { data, error } = await s.download(path);
  if (error || !data || data.size === 0 || data.size > MAX_IMAGE_BYTES) return null;
  return { bytes: new Uint8Array(await data.arrayBuffer()), contentType: data.type || "application/octet-stream", filename: path.split("/").pop() ?? "image" };
}

/** 주소 이름 → 모든 IP(사설 주소 거절용). */
async function resolveHost(host: string): Promise<string[]> {
  const r = await lookup(host, { all: true, verbatim: true });
  return r.map((x) => x.address);
}

const wpDeps: WpDeps = { fetch: nodeFetch, loadImage, resolveHost };

/** 발행기용 워드프레스 설정(관리자 없음). 비밀번호는 서버 안에서만. */
async function wordpressConfig(): Promise<WpConfig | null> {
  const client = publishHubDeps.getClient();
  if (!client) return null;
  let settings: core.HubSettings | null = null;
  try {
    const res = await client.rpc("publish_hub_read_settings", {});
    settings = res.error ? null : core.parseSettings(res.data);
  } catch {
    settings = null;
  }
  if (!settings?.wpSiteUrl || !settings.wpUsername || !settings.wpPasswordSaved) return null;
  const password = await core.readWordpressPassword(publishHubDeps);
  if (!password) return null;
  return { siteUrl: settings.wpSiteUrl, username: settings.wpUsername, password, postStatus: settings.wpPostStatus, defaultCategoryId: settings.wpDefaultCategoryId };
}

/** 실행마다 마감 시각을 받아 만든다(모듈 변수로 두면 동시에 도는 실행끼리 마감이 섞임). */
const wordpressAdapter = (deadlineAt: number): Adapter => async (ctx) => {
  const cfg = await wordpressConfig();
  if (!cfg) return { status: "failed", errorCode: "WP_NOT_CONFIGURED", errorMessage: "워드프레스 주소·사용자 이름·응용 프로그램 비밀번호를 먼저 저장해 주세요." };
  const r = await publishToWordpress(wpDeps, { cfg, targetId: ctx.target.id, preview: ctx.target.preview as WordpressPreview, markFinal: () => ctx.markFinal(), deadlineAt });
  if (r.status === "published") return { status: "published", externalId: r.externalId, externalUrl: r.externalUrl };
  return { status: r.status, errorCode: r.errorCode, errorMessage: r.errorMessage };
};

async function threadsCredential(actorId: string): Promise<{ accessToken: string; threadsUserId: string } | null> {
  const resolveActor = async (): Promise<ActorResult> => ({ ok: true, actorId });
  const listed = await listConnections({ resolveActor, getClient: getServiceRpcClient });
  if (listed.status !== "ok") return null;
  const row = listed.connections.find((c) => c.channel === "threads" && c.status === "connected" && !c.expired && THREADS_PUBLISH_SCOPES.every((s) => c.scopes.includes(s)));
  if (!row) return null;
  const cred = await readCredentialForWorker({ getClient: getServiceRpcClient, getKeyring: () => loadKeyring(process.env) }, { ownerId: actorId, connectionId: row.id, expectChannel: "threads" });
  if (cred.status !== "ok") return null;
  return { accessToken: cred.credential.token.reveal(), threadsUserId: cred.credential.providerAccountId };
}

function kitPorts(deadlineAt: number, workerId: string): KitPorts {
  return {
    publicImageUrl: (img) => signedUrl(img.path),
    deadlineAt: () => deadlineAt,
    copyBlogImage: async (ownerId, image) => {
      const db = createSupabaseServiceClient();
      return ensureBlogImageCopy({
        getClient: publishHubDeps.getClient,
        storageOrigin: () => {
          const { publicUrl } = db?.storage.from(BLOG_COPY_BUCKET).getPublicUrl("probe").data ?? {};
          const endpoint = publicUrl?.split("/storage/v1/object/public/")[0];
          return endpoint?.startsWith("https://") ? endpoint : null;
        },
        read: async (bucket, path) => {
          const result = await db?.storage.from(bucket).download(path);
          if (!result || result.error || !result.data || result.data.size === 0 || result.data.size > MAX_IMAGE_BYTES) return null;
          return { bytes: new Uint8Array(await result.data.arrayBuffer()) };
        },
        write: async (bucket, path, bytes, contentType) => {
          const result = await db?.storage.from(bucket).upload(path, Buffer.from(bytes), { upsert: false, contentType });
          return !!result && !result.error;
        },
      }, { ownerId, hubPath: image.path });
    },
    recordTistoryHandoff: async (targetId, title, html, tags) => {
      const result = await publishHubDeps.getClient()?.rpc("publish_hub_record_handoff", {
        p_target_id: targetId, p_worker: workerId, p_title: title, p_html: html, p_tags: tags,
      });
      return !!result && !result.error && (result.data as { ok?: unknown } | null)?.ok === true;
    },
    threads: {
      open: threadsPublishEnabled,
      credential: threadsCredential,
      publish: async (i) => {
        const r = await publishThreadsPost({
          accessToken: i.accessToken,
          threadsUserId: i.threadsUserId,
          text: i.text,
          imageUrl: i.imageUrls.length === 1 ? i.imageUrls[0] : null,
          imageUrls: i.imageUrls.length > 1 ? i.imageUrls : undefined,
          deadlineAt: i.deadlineAt,
        });
        return { id: r.threadsPostId, permalink: r.permalink ?? null };
      },
      isNotSent: isThreadsPublishNotSent,
      isUnknown: isThreadsPublishOutcomeUnknown,
      minTimeMs: THREADS_MIN_TIME_FOR_FINAL_PUBLISH_MS,
    },
    instagram: {
      open: isInstagramPublishOpen,
      account: async (actorId) => {
        const db = createSupabaseServiceClient();
        if (!db) return null;
        const a = await getInstaAccountForUser(db as never, actorId);
        return a ? { igUserId: a.ig_user_id, accessToken: a.access_token, authMethod: a.auth_method } : null;
      },
      publish: async (i) => {
        const authMethod = i.authMethod as InstagramAuthMethod;
        const base = { actorId: i.actorId, graphBase: graphBaseFor(authMethod), accessToken: i.accessToken, igUserId: i.igUserId, caption: i.caption };
        const r = i.imageUrls.length === 1 ? await publishInstagramPost({ ...base, imageUrl: i.imageUrls[0]! }) : await publishInstagramCarousel({ ...base, imageUrls: i.imageUrls });
        return { mediaId: r.mediaId, permalink: r.permalink || null };
      },
      isUnknown: isInstagramPublishOutcomeUnknown,
      isSwitchOff: (e) => e instanceof Error && e.message === INSTAGRAM_PUBLISH_OFF_MESSAGE,
      // 컨테이너 만들기 + 마지막 게시 요청. 처리 기다리기는 실행 한도(300초)와 예산(240초)의 차이 60초로 덮는다.
      minTimeMs: INSTAGRAM_CONTAINER_TIMEOUT_MS + INSTAGRAM_FINAL_PUBLISH_TIMEOUT_MS,
      // 카드뉴스: 장마다 하위 컨테이너 만들기(보통 1~3초) + 준비 확인(2초 간격 몇 번). 10장이면 150+80=230초로 예산 240초 안.
      perCarouselImageMs: INSTAGRAM_CAROUSEL_PER_IMAGE_MS,
    },
    naver: {
      open: isBlogPublishOpen,
      createPost: async (i) => {
        const db = createSupabaseServiceClient();
        if (!db) return null;
        // 인계 시각 비움 = 확장이 아직 가져가지 않음(키트 확장 경로 조건: naver_input_status null + 인계 30분 안)
        const { data, error } = await db.from("blog_posts").insert({ user_id: i.userId, title: i.title, content: i.contentHtml, excerpt: i.excerpt || null }).select("id").single();
        return error || !data ? null : String((data as { id: number | string }).id);
      },
      handoff: async (i) => {
        const db = createSupabaseServiceClient();
        if (!db) return false;
        const { data, error } = await db
          .from("blog_posts")
          .update({ extension_handoff_at: new Date().toISOString(), naver_input_status: null, naver_input_completed_at: null, naver_input_error: null, naver_run_id: null, naver_lease_expires_at: null })
          .eq("id", i.postId)
          .eq("user_id", i.userId)
          .is("extension_handoff_at", null)
          .select("id")
          .maybeSingle();
        return !error && !!data;
      },
      findPost: async (i) => {
        const db = createSupabaseServiceClient();
        if (!db) throw new Error("no db");
        const { data, error } = await db.from("blog_posts").select("id, extension_handoff_at, naver_input_status, naver_input_completed_at").eq("id", i.postId).eq("user_id", i.userId).maybeSingle();
        if (error) throw new Error("lookup failed");
        if (!data) return "missing";
        const row = data as { extension_handoff_at: string | null; naver_input_status: string | null; naver_input_completed_at: string | null };
        // 이미 넘겼거나 입력이 시작·끝난 글은 다시 넘기지 않는다
        return row.extension_handoff_at || row.naver_input_status || row.naver_input_completed_at ? "entered" : "ready";
      },
      deleteUnhanded: async (i) => {
        const db = createSupabaseServiceClient();
        if (!db) return;
        await db.from("blog_posts").delete().eq("id", i.postId).eq("user_id", i.userId).is("extension_handoff_at", null);
      },
      updateUnhanded: async (i) => {
        const db = createSupabaseServiceClient();
        if (!db) return false;
        // 인계 전·입력 전 글만(그사이 넘어갔으면 0줄 → false, 보내지 않음)
        const { data, error } = await db
          .from("blog_posts")
          .update({ title: i.title, content: i.contentHtml, excerpt: i.excerpt || null })
          .eq("id", i.postId)
          .eq("user_id", i.userId)
          .is("extension_handoff_at", null)
          .is("naver_input_status", null)
          .is("naver_input_completed_at", null)
          .select("id")
          .maybeSingle();
        return !error && !!data;
      },
      sameContent: async (i) => {
        const db = createSupabaseServiceClient();
        if (!db) throw new Error("no db");
        const { data, error } = await db.from("blog_posts").select("title, content").eq("id", i.postId).eq("user_id", i.userId).maybeSingle();
        if (error || !data) throw new Error("lookup failed");
        const row = data as { title: string | null; content: string | null };
        return row.title === i.title && row.content === i.contentHtml;
      },
    },
  };
}

function workerDeps(deadlineAt: number): WorkerDeps {
  const workerId = `publish-hub:${randomUUID()}`;
  return {
    getClient: publishHubDeps.getClient,
    workerId,
    leaseSeconds: LEASE_SECONDS,
    adapters: { wordpress: wordpressAdapter(deadlineAt), ...kitAdapters(kitPorts(deadlineAt, workerId)) },
  };
}

/** 예약 실행(cron 비밀 확인을 마친 경로만). 줄마다 따로, 개수·시간 한도 안에서. */
export function runPublishHubBatch(input: { budgetMs: number; max: number }): Promise<RunOutcome[]> {
  const deadlineAt = Date.now() + input.budgetMs;
  // 20초도 안 남으면 새 줄을 잡지 않는다(어댑터마다 보내기 직전에 한 번 더 확인)
  return runBatch(workerDeps(deadlineAt), { max: input.max, deadlineMs: input.budgetMs, minRemainingMs: 20_000 });
}

/** 승인 관리자 한 건 인계. 티스토리 인계 어댑터만 연결한다. */
export function prepareTistoryHandoff(input: TistoryHandoffRequest): Promise<RunOutcome> {
  const workerId = `publish-hub:${randomUUID()}`;
  const deadlineAt = Date.now() + 60_000;
  return runOnce({
    getClient: publishHubDeps.getClient, workerId, leaseSeconds: LEASE_SECONDS,
    adapters: { tistory: tistoryAdapter(kitPorts(deadlineAt, workerId)) },
  }, { handoff: input });
}

/** 관리자 연결 시험: 설정 읽기로 관리자 확인(DB가 판단) → 저장된 값으로 워드프레스에 묻기(글은 만들지 않음). */
export async function testWordpressConnection(input: { actorId: string }): Promise<WpConnection | { ok: false; reason: "denied"; message: string }> {
  const s = await core.getSettings(publishHubDeps, { actorId: input.actorId });
  if (!s.ok) return { ok: false, reason: "denied", message: s.message };
  const password = s.data.wpPasswordSaved ? await core.readWordpressPassword(publishHubDeps) : null;
  return testConnection(wpDeps, { siteUrl: s.data.wpSiteUrl ?? undefined, username: s.data.wpUsername ?? undefined, password: password ?? undefined });
}

/** "확인" 단추(모름 줄): 고정 슬러그로 워드프레스 글을 찾아본다. 찾으면 관리자가 그 주소로 '주소 적기'. */
export async function lookupWordpressTarget(input: { actorId: string; targetId: string }): Promise<{ ok: true; post: { id: string; link: string | null } | null } | { ok: false; message: string }> {
  const s = await core.getSettings(publishHubDeps, { actorId: input.actorId });
  if (!s.ok) return { ok: false, message: s.message };
  const cfg = await wordpressConfig();
  if (!cfg) return { ok: false, message: "워드프레스 설정이 비어 있습니다." };
  const r = await lookupHubPost(wpDeps, { cfg, targetId: input.targetId });
  return r === "error" ? { ok: false, message: "워드프레스에 묻지 못했습니다. 연결 시험을 해 주세요." } : { ok: true, post: r };
}
