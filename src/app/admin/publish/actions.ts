"use server";
/**
 * 발행 허브 관리자 서버 동작(FRONT-PUBLISH-HUB). Backend 함수(@/server/publish-hub/*)만 부르는 얇은 배선이다(계약 1·7절).
 * - actorId는 양식 값이 아니라 getViewer()로 확인한 승인 관리자(로그인 + approved + admin)의 세션에서 꺼낸다. DB 함수도 다시 확인한다.
 * - 바꾸는 동작은 화면이 본 판 번호(expectedVersion)를 함께 보낸다. 다르면 CONFLICT → 새로 불러오기.
 * - 발행은 줄을 queued로만 바꾼다. 티스토리 단건 인계 준비는 별도 동작이며 외부 게시를 시작하지 않는다.
 *   일반 발행은 요청 안에서 바로 보내지 않는다:
 *   요청 시간 초과로 같은 동작이 다시 들어와도 게시가 두 번 나가지 않게(마지막 발행 재시도 0). 다시 보내기는 사유를 적는 승인만.
 * - 실패 안내에는 서버가 돌려준 쉬운 말만 쓰고 입력 원문(비밀번호 포함)은 담지 않는다.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getViewer } from "@/lib/auth/viewer";
import {
  cancelTarget, deleteWordpressPassword, getItem, markTistoryHandoffCopied, queuePublish, resolveTarget, saveItem, saveSettings, saveTarget, saveWordpressPassword, setHubSwitch, suggestPreview,
  HUB_PLATFORMS, type HubOutcome, type HubPlatform, type HubTarget,
} from "@/server/publish-hub/service";
import { prepareHubImageUpload, setHubImageCleanupMode } from "@/server/publish-hub/images-service";
import { lookupWordpressTarget, prepareTistoryHandoff, testWordpressConnection } from "@/server/publish-hub/worker-service";
import { isHubPickChannel, pickerHref } from "./_source/form";
import type { HubFormState } from "./_view/form-state";
import { BASE, connectionNotice, kstLocalToIso, PLATFORM_NAME, PLATFORM_READY, SETTINGS_HREF, splitTags } from "./_view/labels";

async function actorId(): Promise<string | null> {
  const viewer = await getViewer();
  return viewer.kind === "member" && viewer.approval === "approved" && viewer.roles.includes("admin") ? viewer.userId : null;
}

const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
const intOf = (raw: string): number => (/^\d{1,12}$/.test(raw) ? Number(raw) : Number.NaN);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isPlatform = (v: string): v is HubPlatform => (HUB_PLATFORMS as readonly string[]).includes(v);
const itemPath = (id: string) => (UUID.test(id) ? `${BASE}/${id}` : BASE);

const denied = (prev: HubFormState): HubFormState => ({ seq: prev.seq + 1, tone: "error", message: "승인된 관리자만 처리할 수 있습니다." });
const say = (prev: HubFormState, tone: HubFormState["tone"], message: string, extra: Partial<HubFormState> = {}): HubFormState => ({ seq: prev.seq + 1, tone, message, ...extra });

export async function recordTistoryCopyAction(targetId: string, packageHash: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const actor = await actorId();
  if (!actor) return { ok: false, message: "승인된 관리자만 처리할 수 있습니다." };
  const out = await markTistoryHandoffCopied({ actorId: actor, targetId, packageHash });
  return out.ok ? { ok: true } : { ok: false, message: out.message };
}

/** 서버 실패 → 화면 상태. BLOCKED는 플랫폼별 목록, CONFLICT는 새로 불러오기. */
function failState<T>(out: Extract<HubOutcome<T>, { ok: false }>, prev: HubFormState): HubFormState {
  if (out.code === "BLOCKED") {
    const blocks = Object.entries(out.blocks ?? {}).flatMap(([p, list]) => (list ?? []).map((b) => ({ name: PLATFORM_NAME[p as HubPlatform] ?? p, message: b.message })));
    return say(prev, "error", "발행 전에 고칠 것이 있어 아무 곳도 보내지 않았습니다", { blocks });
  }
  if (out.code === "CONFLICT") return say(prev, "warning", out.message || "다른 곳에서 먼저 바꿨습니다. 새로 불러온 뒤 다시 해 주세요.", { reload: true });
  if (out.code === "NOT_CONFIGURED") return say(prev, "warning", "지금은 처리할 수 없습니다. 잠시 뒤 다시 해 주세요.");
  return say(prev, "error", out.message);
}

function done(path: string, notice: string): never {
  revalidatePath(path);
  if (path !== BASE) revalidatePath(BASE);
  redirect(`${path}?notice=${notice}`);
}

// ---------------------------------------------------------------- 원문
type ImageIn = { path: string; alt?: string };
function parseImages(raw: string): ImageIn[] | null {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return null;
    return v.flatMap((x) => (x && typeof x === "object" && typeof (x as ImageIn).path === "string"
      ? [typeof (x as ImageIn).alt === "string" && (x as ImageIn).alt ? { path: (x as ImageIn).path, alt: (x as ImageIn).alt } : { path: (x as ImageIn).path }]
      : []));
  } catch {
    return null;
  }
}

export async function saveItemAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const itemId = text(fd, "itemId");
  const images = parseImages(text(fd, "images"));
  if (!images) return say(prev, "error", "사진 목록이 올바르지 않습니다. 새로 불러온 뒤 다시 해 주세요.");
  const coverRaw = text(fd, "coverIndex");
  const out = await saveItem({
    actorId: actor,
    itemId: itemId || null,
    expectedVersion: itemId ? intOf(text(fd, "expectedVersion")) : null,
    title: text(fd, "title").trim(),
    bodyHtml: text(fd, "bodyHtml"),
    summary: text(fd, "summary"),
    tags: splitTags(text(fd, "tags")),
    images,
    coverIndex: coverRaw === "" || !images.length ? null : intOf(coverRaw),
    linkUrl: text(fd, "linkUrl").trim() || null,
  });
  if (!out.ok) return failState(out, prev);
  // 채널 입구의 '새 원문'(티스토리·워드프레스): 허용 목록 채널만 이어 받아 그 채널 초안 만들기 확인 화면으로(초안은 그 화면 단추로만, 발행 없음)
  const channel = text(fd, "channel");
  if (!itemId && isHubPickChannel(channel) && UUID.test(out.data.id)) {
    revalidatePath(BASE);
    redirect(pickerHref(channel, { source: out.data.id }));
  }
  done(itemPath(out.data.id), itemId ? "saved" : "created");
}

/** 사진 올리기 준비: 서버가 경로·서명 주소를 정한다(브라우저가 그 주소로 바로 올림). */
export async function prepareUploadAction(input: { contentType: string; size: number }): Promise<{ ok: true; path: string; signedUrl: string } | { ok: false; message: string }> {
  const actor = await actorId();
  if (!actor) return { ok: false, message: "승인된 관리자만 사진을 올릴 수 있습니다." };
  const out = await prepareHubImageUpload({ actorId: actor, contentType: input?.contentType, size: input?.size });
  return out.ok ? { ok: true, path: out.data.path, signedUrl: out.data.signedUrl } : { ok: false, message: out.message };
}

// ---------------------------------------------------------------- 곳마다 미리보기
const strOf = (v: unknown, fallback: string) => (typeof v === "string" ? v : fallback);
const arrOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** 저장된 미리보기(없으면 원문 기본값) 위에 화면에서 고칠 수 있는 칸만 바꾼다. 본문·사진 같은 나머지 칸은 그대로 둔다. */
function editedPreview(platform: HubPlatform, base: Record<string, unknown>, fd: FormData): Record<string, unknown> {
  switch (platform) {
    case "wordpress":
      return { ...base, title: text(fd, "title"), excerpt: text(fd, "excerpt"), tags: splitTags(text(fd, "tags")), images: arrOf(base.images), featured_index: base.featured_index ?? null, content_html: strOf(base.content_html, "") };
    case "naver_blog":
    case "tistory":
      return { ...base, title: text(fd, "title"), tags: splitTags(text(fd, "tags")), content_html: strOf(base.content_html, "") };
    case "instagram":
      return { ...base, caption: text(fd, "caption"), images: arrOf(base.images) };
    case "threads":
      return { ...base, text: text(fd, "text"), image: base.image ?? null };
  }
}

export async function savePreviewAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const itemId = text(fd, "itemId");
  const platform = text(fd, "platform");
  if (!isPlatform(platform)) return say(prev, "error", "모르는 플랫폼입니다.");
  const cur = await getItem({ actorId: actor, itemId });
  if (!cur.ok) return failState(cur, prev);
  const target = cur.data.targets.find((t) => t.platform === platform);
  const suggestion = suggestPreview(platform, cur.data.item) as unknown as Record<string, unknown>;
  const preview = text(fd, "mode") === "default" ? suggestion : editedPreview(platform, target ? target.preview : suggestion, fd);
  const evRaw = text(fd, "expectedVersion");
  const out = await saveTarget({ actorId: actor, itemId, platform, preview, expectedVersion: evRaw ? intOf(evRaw) : null });
  if (!out.ok) return failState(out, prev);
  done(itemPath(itemId), "preview");
}

// ---------------------------------------------------------------- 발행·예약
/** 미리보기가 아직 없는 곳은 원문 기본값으로 먼저 만든다(시안: "기본 콘텐츠에서 자동으로 만든 모양"). */
async function ensureTargets(actor: string, itemId: string, platforms: HubPlatform[]): Promise<HubOutcome<HubTarget[]>> {
  const cur = await getItem({ actorId: actor, itemId });
  if (!cur.ok) return cur;
  for (const p of platforms) {
    if (cur.data.targets.some((t) => t.platform === p)) continue;
    const out = await saveTarget({ actorId: actor, itemId, platform: p, preview: suggestPreview(p, cur.data.item) });
    if (!out.ok) return out;
  }
  return { ok: true, data: [] };
}

export async function publishAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const itemId = text(fd, "itemId");
  const platforms = [...new Set(fd.getAll("platforms").filter((v): v is string => typeof v === "string"))].filter(isPlatform).filter((p) => PLATFORM_READY[p]);
  if (!platforms.length) return say(prev, "error", "올릴 곳을 하나 이상 골라 주세요.");
  let scheduledAt: string | null = null;
  if (text(fd, "mode") === "schedule") {
    scheduledAt = kstLocalToIso(text(fd, "scheduledAt"));
    if (!scheduledAt) return say(prev, "error", "예약 시각을 골라 주세요.");
  }
  const made = await ensureTargets(actor, itemId, platforms);
  if (!made.ok) return failState(made, prev);
  const out = await queuePublish({ actorId: actor, itemId, platforms, scheduledAt });
  if (!out.ok) return failState(out, prev);
  done(itemPath(itemId), scheduledAt ? "scheduled" : "queued");
}

/** 결과판 한 줄의 발행·다시 발행(그 플랫폼만). */
export async function republishAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const itemId = text(fd, "itemId");
  const platform = text(fd, "platform");
  if (!isPlatform(platform) || !PLATFORM_READY[platform]) return say(prev, "error", "이 플랫폼은 아직 발행할 수 없습니다.");
  const out = await queuePublish({ actorId: actor, itemId, platforms: [platform] });
  if (!out.ok) return failState(out, prev);
  done(itemPath(itemId), "queued");
}

export async function cancelAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const out = await cancelTarget({ actorId: actor, targetId: text(fd, "targetId"), expectedVersion: intOf(text(fd, "expectedVersion")) });
  if (!out.ok) return failState(out, prev);
  done(itemPath(text(fd, "itemId")), "done");
}

export async function prepareTistoryHandoffAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const itemId = text(fd, "itemId");
  const targetId = text(fd, "targetId");
  const expectedVersion = intOf(text(fd, "expectedVersion"));
  if (!UUID.test(itemId) || !UUID.test(targetId) || !Number.isInteger(expectedVersion) || expectedVersion < 1 || expectedVersion > 2147483647) {
    return say(prev, "error", "원문 번호나 판 번호가 올바르지 않습니다.");
  }

  const out = await prepareTistoryHandoff({ actorId: actor, itemId, targetId, expectedVersion });
  if (out.kind === "done" && out.status === "needs_human") done(itemPath(itemId), "tistory-handoff");
  if (out.kind === "error") {
    if (out.message === "CONFLICT") return say(prev, "warning", "다른 곳에서 먼저 바뀌었습니다. 새로 불러온 뒤 다시 확인해 주세요.", { reload: true });
    if (out.message === "NOT_FOUND") return say(prev, "error", "본인이 만든 원문의 티스토리 줄을 찾을 수 없습니다.");
    if (out.message === "INVALID_TRANSITION") return say(prev, "warning", "보관하지 않은 원문의 티스토리 글이 예약 없이 대기 중일 때만 인계할 수 있습니다.", { reload: true });
    if (out.message === "SWITCH_OFF") return say(prev, "warning", "게시 스위치가 꺼져 인계를 준비하지 않았습니다.", { reload: true });
  }
  return say(prev, "warning", "인계 준비를 마치지 못했습니다. 새로 불러와 이 글의 결과를 먼저 확인해 주세요.", { reload: true });
}

/** 주소 적기(mark_published) / 다시 보내기 승인(approve_resend, 사유 필수) / 안 올림으로 닫기(dismiss). */
export async function resolveAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const action = text(fd, "action");
  if (action !== "mark_published" && action !== "approve_resend" && action !== "dismiss") return say(prev, "error", "모르는 처리입니다.");
  if (action === "approve_resend" && !text(fd, "reason").trim()) return say(prev, "error", "플랫폼에 글이 없음을 확인한 내용을 사유로 적어 주세요.");
  const out = await resolveTarget({
    actorId: actor,
    targetId: text(fd, "targetId"),
    expectedVersion: intOf(text(fd, "expectedVersion")),
    action,
    externalUrl: action === "mark_published" ? text(fd, "externalUrl") : undefined,
    reason: action === "approve_resend" ? text(fd, "reason") : undefined,
  });
  if (!out.ok) return failState(out, prev);
  done(itemPath(text(fd, "itemId")), action === "approve_resend" ? "queued" : "done");
}

/** 확인 필요 워드프레스 줄: 고정 표시로 글을 찾아본다. 찾으면 주소를 알려 주고, 적는 일은 관리자가 '주소 적기'로 한다(계약 7절 5). */
export async function wpCheckAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const targetId = text(fd, "targetId");
  if (!UUID.test(targetId)) return say(prev, "error", "발행 줄 번호가 올바르지 않습니다.");
  const r = await lookupWordpressTarget({ actorId: actor, targetId });
  if (!r.ok) return say(prev, "error", r.message);
  if (!r.post) return say(prev, "warning", "워드프레스에서 이 줄의 글을 찾지 못했습니다", { detail: "올라가지 않은 것으로 보입니다. 확인했다면 사유를 적고 다시 보내기를 승인할 수 있습니다." });
  return say(prev, "info", "워드프레스에서 글을 찾았습니다", { detail: r.post.link ? `주소: ${r.post.link} — '주소 적기'에 이 주소를 붙여 저장하세요.` : `글 번호 ${r.post.id}. 워드프레스에서 주소를 확인해 '주소 적기'로 저장하세요.` });
}

// ---------------------------------------------------------------- 연결 설정
export async function saveSettingsAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const cat = text(fd, "wpDefaultCategoryId").trim();
  const out = await saveSettings({
    actorId: actor,
    expectedVersion: intOf(text(fd, "expectedVersion")),
    wpSiteUrl: text(fd, "wpSiteUrl").trim() || null,
    wpUsername: text(fd, "wpUsername").trim() || null,
    wpDefaultCategoryId: cat ? intOf(cat) : null,
    wpPostStatus: text(fd, "wpPostStatus"),
    tistoryBlogUrl: text(fd, "tistoryBlogUrl").trim() || null,
  });
  if (!out.ok) return failState(out, prev);
  done(SETTINGS_HREF, "saved");
}

export async function savePasswordAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const out = await saveWordpressPassword({ actorId: actor, password: text(fd, "password") });
  if (!out.ok) return failState(out, prev);
  done(SETTINGS_HREF, "password_saved");
}

export async function deletePasswordAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const out = await deleteWordpressPassword({ actorId: actor, confirm: text(fd, "confirm") });
  if (!out.ok) return failState(out, prev);
  done(SETTINGS_HREF, "password_deleted");
}

/** 연결 시험: 글은 만들지 않는다. 결과는 이 양식 위에만 보인다(이동 없음). */
export async function testConnectionAction(prev: HubFormState): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const n = connectionNotice(await testWordpressConnection({ actorId: actor }));
  return say(prev, n.tone, n.title, { detail: n.body || null });
}

export async function setSwitchAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const out = await setHubSwitch({
    actorId: actor,
    scope: text(fd, "scope"),
    enabled: text(fd, "enabled") === "true",
    expectedVersion: intOf(text(fd, "expectedVersion")),
    reason: text(fd, "reason"),
  });
  if (!out.ok) return failState(out, prev);
  done(SETTINGS_HREF, out.data.changed ? "switch" : "switch_same");
}

// ---------------------------------------------------------------- 사진 정리 방식
/**
 * 사진 정리 방식 바꾸기: 화면에서는 끔과 세기만 사이만 바꾼다.
 * 지우기(delete)는 Backend 보완 3건과 주인님 승인 뒤에 따로 연다(설계 결정 3: 2주 지켜본 뒤 여쭘). 양식 값을 바꿔 보내도 여기서 막는다.
 */
export async function setImageCleanupModeAction(prev: HubFormState, fd: FormData): Promise<HubFormState> {
  const actor = await actorId();
  if (!actor) return denied(prev);
  const mode = text(fd, "mode");
  if (mode !== "off" && mode !== "count") return say(prev, "error", "이 화면에서는 끔과 세기만 사이만 바꿀 수 있습니다.");
  const out = await setHubImageCleanupMode({ actorId: actor, mode, expectedVersion: intOf(text(fd, "expectedVersion")) });
  if (!out.ok) {
    if (out.code === "CONFLICT") return say(prev, "warning", out.message || "다른 곳에서 먼저 바꿨습니다. 새로 불러온 뒤 다시 해 주세요.", { reload: true });
    if (out.code === "NOT_CONFIGURED") return say(prev, "warning", "지금은 처리할 수 없습니다. 잠시 뒤 다시 해 주세요.");
    return say(prev, "error", out.message);
  }
  done(SETTINGS_HREF, "cleanup");
}
