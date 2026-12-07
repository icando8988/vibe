import "server-only";
import { createAdminClient } from "@/server/kit-instagram/lib/cardnews/supabase/admin";
import { checkProgramAccess } from "@/server/kit-instagram/lib/cardnews/programAccess";
import { THIS_PROGRAM_SLUG } from "@/server/kit-instagram/lib/cardnews/access";
import { getMemberInstagramAccount } from "./memberAccount";
import { InstagramConnectionLostError, graphBaseFor, publishInstagramCarousel, publishInstagramPost } from "@/server/kit-instagram/lib/instagram/publish";
import { exemptInFilter, loadRetentionExemptIds } from "@/server/kit-instagram/lib/retentionExempt";
import { findSameRecentPost, isTooLate, isTransientPublishError, TOO_LATE_MESSAGE, type RecentMedia } from "@/server/kit-instagram/lib/cardnews/schedule";

// 인스타 게시 기록·예약 게시(v1.19). 즉시 게시와 예약 실행이 같은 함수(publishPaths)를 쓴다.
// 게시 기록 표 cns_insta_posts — 회원 본인만 읽기(RLS), 쓰기는 이 서버 코드만. 생성 30일 뒤 삭제(cleanupOldPosts).

export const BUCKET = "cardnews-images";
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const STUCK_MS = 30 * 60 * 1000;

export function validPaths(userId: string, paths: string[]): boolean {
  const prefix = `${userId}/insta/`;
  return paths.length >= 1 && paths.length <= 10 && paths.every((p) => p.startsWith(prefix) && !p.includes("..") && /\.jpg$/.test(p));
}

export function removeImages(paths: string[]) {
  if (!paths.length) return Promise.resolve();
  return createAdminClient().storage.from(BUCKET).remove(paths).then(() => undefined).catch(() => undefined);
}

/** 게시 성공 뒤: 첫 장은 그날 게시 목록 썸네일로 남기고 나머지만 지운다(남긴 장은 30일 정리 cleanupOldPosts가 행과 함께 지움). 실패·취소는 removeImages로 전부 지운다 */
export function removeImagesKeepThumb(paths: string[]) {
  return removeImages(paths.slice(1));
}

export type PublishOutcome = { ok: true; permalink: string; username: string } | { ok: false; error: string; needConnect?: boolean };

/** 회원 본인 연결값(공용 insta_accounts)으로 이미지 경로들을 게시한다. 이미지 삭제는 호출부가 한다. */
export async function publishPaths(userId: string, paths: string[], caption: string): Promise<PublishOutcome> {
  const account = await getMemberInstagramAccount(userId);
  if (!account) return { ok: false, error: "연결된 인스타그램 계정이 없습니다. 「API키등록·플랫폼연동」에서 한 번 연결하면 바로 쓸 수 있어요.", needConnect: true };
  if (account.expired) return { ok: false, error: "인스타그램 연결이 만료되었습니다. 「API키등록·플랫폼연동」에서 다시 연결해 주세요.", needConnect: true };
  const storage = createAdminClient().storage.from(BUCKET);
  const imageUrls = paths.map((p) => storage.getPublicUrl(p).data.publicUrl);
  try {
    const base = { actorId: userId, graphBase: graphBaseFor(account.authMethod), accessToken: account.accessToken, igUserId: account.igUserId, caption };
    const result = imageUrls.length === 1 ? await publishInstagramPost({ ...base, imageUrl: imageUrls[0]! }) : await publishInstagramCarousel({ ...base, imageUrls });
    return { ok: true, permalink: result.permalink, username: account.username };
  } catch (err) {
    // 연결 끊김·권한 빠짐: 다시 연결 안내 + 연결 단추(needConnect) — 재시도 없음
    if (err instanceof InstagramConnectionLostError) return { ok: false, error: err.message, needConnect: true };
    const msg = String((err as Error)?.message ?? "").split(account.accessToken).join("***").slice(0, 300);
    return { ok: false, error: `인스타그램 게시에 실패했습니다. ${msg}` };
  }
}

/** 회원 본인 계정의 최근 게시물(최대 10개). 조회 실패는 null — 호출부는 그때 평소대로 진행한다(v1.21) */
export async function fetchRecentMedia(userId: string): Promise<RecentMedia[] | null> {
  const account = await getMemberInstagramAccount(userId);
  if (!account || account.expired) return null;
  try {
    const url = `${graphBaseFor(account.authMethod)}/${account.igUserId}/media?fields=caption,timestamp,permalink&limit=10&access_token=${encodeURIComponent(account.accessToken)}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: RecentMedia[] };
    return Array.isArray(body.data) ? body.data : null;
  } catch {
    return null;
  }
}

/** 게시된 기록에 남기는 안내 — 응답은 실패였지만 인스타에 이미 올라간 것을 확인해 다시 올리지 않은 경우(v1.23, 게시됨 기록의 error_message는 원래 비어 있어 안내 칸으로 쓴다) */
/** 게시는 됐는데 글 주소만 못 받은 경우의 안내(2026-12-05) — 게시됨 기록의 안내 칸(error_message)에 남긴다 */
export const NO_PERMALINK_NOTE = "인스타그램에 게시됐지만 글 주소를 확인하지 못했습니다. 다시 올리지 말고 인스타그램 앱에서 확인해 주세요.";

export const ALREADY_POSTED_NOTE = "응답이 늦었지만 인스타그램에 이미 올라간 것을 확인해 다시 올리지 않았습니다.";

/**
 * 예약 게시가 일시 오류(시간 초과·5xx·네트워크)로 끝났을 때의 실패 안내(2026-12-07, 주인님 결정 12-04 "게시 재시도 0").
 * 시간 초과여도 실제로는 올라갔을 수 있어 자동으로 다시 올리지 않는다. 회원이 인스타에서 확인한 뒤 직접 다시 게시한다.
 */
export const CHECK_ON_INSTAGRAM_NOTE = "게시 결과를 확인하지 못했습니다. 인스타그램에 올라갔는지 먼저 확인해 주세요. 같은 글이 두 번 올라가지 않도록 자동으로 다시 올리지 않았습니다.";

/** 예전 수정본(10분 뒤 한 번 더)이 남긴 「다시 시도 대기」 예약의 표시. 이 글은 다시 올리지 않고 중복 확인만 한다. */
export const LEGACY_RETRY_PREFIX = "1차 실패";

export interface PostRecordInput {
  userId: string;
  projectId: string | null;
  title: string;
  paths: string[];
  caption: string;
}

/** 프로젝트 id가 이 회원 것일 때만 남긴다(다른 회원 프로젝트 연결 방지) */
export async function ownProjectId(userId: string, projectId: unknown): Promise<string | null> {
  if (typeof projectId !== "string" || !/^[0-9a-f-]{36}$/i.test(projectId)) return null;
  const { data } = await createAdminClient().from("cns_projects").select("id").eq("id", projectId).eq("user_id", userId).maybeSingle();
  return data?.id ?? null;
}

export async function insertPost(rec: PostRecordInput, fields: Record<string, unknown>) {
  const { data, error } = await createAdminClient()
    .from("cns_insta_posts")
    .insert({ user_id: rec.userId, project_id: rec.projectId, title: rec.title.slice(0, 120), image_paths: rec.paths, page_count: rec.paths.length, caption: rec.caption, ...fields })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

export interface DispatchOptions {
  /** 이 회원의 글만(회원 cron-job.org 실행, v1.24) */
  userId?: string;
  /** 운영자(Vercel) 실행에서 제외할 회원: cron-job.org를 고른 회원·일시정지 회원(v1.24) */
  excludeUserIds?: string[];
  /** Vercel 방식이 꺼진 사이트에서 운영자 실행이 Vercel 회원 글을 만나면 게시하지 않고 이 안내로 실패 처리(v1.24) */
  failWithMessage?: string;
}

/** 예약 시각이 지난 글을 한 건씩 잠그고(scheduled→publishing) 게시한다. 같은 글이 두 번 올라가지 않게 조건부로 잠근다. */
export async function dispatchDuePosts(limit = 10, options: DispatchOptions = {}): Promise<{ id: string; status: string }[]> {
  const admin = createAdminClient();
  let query = admin
    .from("cns_insta_posts")
    .select("id, user_id, image_paths, caption, error_message, updated_at, scheduled_at")
    .eq("status", "scheduled")
    .lte("scheduled_at", new Date().toISOString());
  if (options.userId) query = query.eq("user_id", options.userId);
  if (options.excludeUserIds?.length) query = query.not("user_id", "in", `(${options.excludeUserIds.join(",")})`);
  const { data: due } = await query.order("scheduled_at", { ascending: true }).limit(limit);
  const results: { id: string; status: string }[] = [];
  for (const post of due ?? []) {
    const { data: claimed } = await admin
      .from("cns_insta_posts")
      .update({ status: "publishing", updated_at: new Date().toISOString() })
      .eq("id", post.id)
      .eq("status", "scheduled")
      .select("id")
      .maybeSingle();
    if (!claimed) continue; // 다른 실행이 먼저 가져감
    const finish = (fields: Record<string, unknown>) => admin.from("cns_insta_posts").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", post.id);
    // 실행 방식이 준비 안 됐거나(failWithMessage) 24시간 넘게 밀린 예약은 올리지 않는다(v1.24)
    const skipMessage = options.failWithMessage ?? (isTooLate(post.scheduled_at) ? TOO_LATE_MESSAGE : null);
    if (skipMessage) {
      await finish({ status: "failed", error_message: skipMessage });
      await removeImages(post.image_paths ?? []);
      results.push({ id: post.id, status: "failed" });
      continue;
    }
    const access = await checkProgramAccess(admin, post.user_id, THIS_PROGRAM_SLUG);
    if (!access.allowed) {
      await finish({ status: "failed", error_message: "예약 시각에 프로그램 이용 권한(또는 핸드폰 등록)이 확인되지 않아 게시하지 않았습니다." });
      await removeImages(post.image_paths ?? []);
      results.push({ id: post.id, status: "failed" });
      continue;
    }
    // 재시도 0(주인님 결정 12-04, 2026-12-07 맞춤): 예전 수정본이 남긴 「다시 시도 대기」 글은 두 번째 게시를 하지 않는다.
    // 중복 확인 장치(v1.21)는 그대로 — 1차 시도가 실제로 올라갔으면 게시됨으로, 아니면 확인 안내와 함께 실패로 남긴다.
    if (post.error_message?.startsWith(LEGACY_RETRY_PREFIX)) {
      const same = findSameRecentPost((await fetchRecentMedia(post.user_id)) ?? [], post.caption ?? "", Date.now(), post.updated_at ? Date.parse(post.updated_at) : undefined);
      if (same) {
        await finish({ status: "published", published_at: same.timestamp ? new Date(same.timestamp).toISOString() : new Date().toISOString(), permalink: same.permalink ?? null, error_message: ALREADY_POSTED_NOTE });
        await removeImagesKeepThumb(post.image_paths ?? []);
        results.push({ id: post.id, status: "already_published" });
        continue;
      }
      // 다른 실패 기록과 똑같이 이미지를 지운다(다시 올릴 때는 스튜디오에서 새로 게시). 사유에 1차 오류를 함께 남긴다.
      await finish({ status: "failed", error_message: `${CHECK_ON_INSTAGRAM_NOTE} (${post.error_message})`.slice(0, 400) });
      await removeImages(post.image_paths ?? []);
      results.push({ id: post.id, status: "failed" });
      continue;
    }
    const out = await publishPaths(post.user_id, post.image_paths ?? [], post.caption ?? "");
    // 일시 오류(시간 초과 포함)는 다시 시도하지 않고 실패로 남긴다. 실제로 올라갔을 수 있으니 확인 안내를 앞에 붙인다.
    const failMessage = !out.ok && !out.needConnect && isTransientPublishError(out.error) ? `${CHECK_ON_INSTAGRAM_NOTE} ${out.error}`.slice(0, 400) : out.ok ? null : out.error;
    await finish(out.ok ? { status: "published", published_at: new Date().toISOString(), permalink: out.permalink || null, ig_username: out.username, error_message: out.permalink ? null : NO_PERMALINK_NOTE } : { status: "failed", error_message: failMessage });
    await (out.ok ? removeImagesKeepThumb : removeImages)(post.image_paths ?? []);
    results.push({ id: post.id, status: out.ok ? "published" : "failed" });
  }
  return results;
}

/** 30일 지난 기록·남은 이미지 정리, 30분 넘게 「게시 중」에 멈춘 글은 실패 처리.
 *  30일 보관 예외 회원(profiles.retention_exempt — 관리자·시험 계정·저장 구독 연장 회원)의 기록은 지우지 않는다(2026-11-13).
 *  예외 목록을 읽지 못하면 30일 삭제는 이번 회차를 건너뛴다(잘못 지우지 않게). 멈춘 글 처리는 삭제가 아니므로 그대로 한다. */
export async function cleanupOldPosts(): Promise<{ deleted: number; unstuck: number; skipped?: "exempt_unavailable" }> {
  const admin = createAdminClient();
  const cutoff = new Date(Date.now() - RETENTION_MS).toISOString();
  let exempt: string | null | undefined;
  try {
    exempt = exemptInFilter(await loadRetentionExemptIds(admin));
  } catch {
    exempt = undefined;
  }
  let old: { id: string; image_paths: string[] | null }[] = [];
  if (exempt !== undefined) {
    let query = admin.from("cns_insta_posts").select("id, image_paths").lt("created_at", cutoff);
    if (exempt) query = query.not("user_id", "in", exempt);
    old = (await query.limit(200)).data ?? [];
    for (const o of old) await removeImages(o.image_paths ?? []);
    if (old.length) await admin.from("cns_insta_posts").delete().in("id", old.map((o) => o.id));
  }
  const { data: stuck } = await admin
    .from("cns_insta_posts")
    .update({ status: "failed", error_message: "게시 처리가 너무 오래 걸려 중단했습니다. 인스타그램에서 올라갔는지 확인한 뒤 다시 시도해 주세요.", updated_at: new Date().toISOString() })
    .eq("status", "publishing")
    .lt("updated_at", new Date(Date.now() - STUCK_MS).toISOString())
    .select("id");
  return { deleted: old.length, unstuck: stuck?.length ?? 0, ...(exempt === undefined ? { skipped: "exempt_unavailable" as const } : {}) };
}
