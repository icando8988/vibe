"use server";
/**
 * 공통 원문 관리자 서버 동작(FRONT 공통 원문 실제 연결). Backend 서비스(@/server/publish-hub/service) 함수만 부르는 얇은 배선이다.
 * 계약: .ai/results/BE-COMMON-SOURCE-SERVER-WIRING-R2-ON-55876D71-CC-BACKEND-01.md
 * - actorId는 양식 값이 아니라 getViewer()로 확인한 승인 관리자에서 꺼낸다. DB 함수도 다시 확인한다.
 * - 실패는 같은 화면으로 돌아가 주소의 error(=화면 오류 코드)로 보인다. 입력 원문은 주소에 싣지 않는다(검색어·커서·원문 번호만).
 * - 사진 고르기는 null(아직 안 고름)과 [](사진 없이)를 섞지 않고 그대로 넘긴다.
 * - 원문 → 키트 글은 요청 키(request_key)를 함께 보낸다. 다시 시도해도 되는 실패는 같은 키로 돌아가 같은 작업을 이어 간다.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { errorView } from "@/components/common-source/labels";
import { encodeCursor } from "@/components/common-source/source-picker";
import type { SourceError } from "@/components/common-source/types";
import { getViewer } from "@/lib/auth/viewer";
import { captureKitPost, createKitPost, createTargetFromSource, getSource, refreshTarget, restoreTargetRevision } from "@/server/publish-hub/service";
import {
  failToSourceError, isHubPickChannel, isKitChannel, KIT_NEW, KIT_POST_ID_RE, kitEditHref, kitPostField, parseImageChoice, parseKitPostForm, parsePickerForm, parseRefreshForm,
  pickerHref, PUBLISH_NEW, refreshOutcomeOf, UUID_RE,
} from "./_source/form";
import type { PickChannel } from "./_source/form";

async function actorId(): Promise<string | null> {
  const viewer = await getViewer();
  return viewer.kind === "member" && viewer.approval === "approved" && viewer.roles.includes("admin") ? viewer.userId : null;
}
const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};
const HUB_ONLY = ["tistory"] as const;
const isPickChannel = (v: string): v is PickChannel => isKitChannel(v) || (HUB_ONLY as readonly string[]).includes(v);
const errParams = (e: SourceError) => ({ error: e.code, raw: e.code === "UNKNOWN" ? e.raw : undefined });

/** 원문 고르기(SourcePicker) 단추 하나. 새 원문·찾기·더 보기·초안 만들기·초안 열기. */
export async function sourcePickAction(formData: FormData): Promise<void> {
  const channel = text(formData, "channel");
  if (!isPickChannel(channel)) redirect(PUBLISH_NEW);
  const actor = await actorId();
  if (!actor) redirect(pickerHref(channel, { error: "ADMIN_ONLY" }));
  const intent = parsePickerForm(formData);
  switch (intent.kind) {
    case "new":
      // 키트 채널은 키트 새 글(저장 뒤 키트 띠에서 원문으로), 티스토리·워드프레스는 채널을 단 새 원문 쓰기(저장 뒤 그 채널 초안 만들기 확인)
      redirect(isHubPickChannel(channel) ? pickerHref(channel, { start: "new" }) : KIT_NEW[channel]);
    case "search":
      redirect(pickerHref(channel, { q: intent.query }));
    case "more":
      redirect(pickerHref(channel, { q: intent.query, cursor: encodeCursor(intent.cursor) }));
    case "open": {
      // 키트 글이 있으면 키트 편집, 없으면 허브 원문 화면(허브 초안)
      const kit = text(formData, kitPostField(intent.sourceId));
      if (isKitChannel(channel) && (channel === "wordpress" ? UUID_RE : KIT_POST_ID_RE).test(kit)) redirect(kitEditHref(channel, kit));
      redirect(`/admin/publish/${intent.sourceId}`);
    }
    case "use": {
      // 키트 채널은 사진 고르기 단계로, 티스토리는 최신 원문으로 허브 초안을 만든다.
      if (isKitChannel(channel)) redirect(pickerHref(channel, { source: intent.sourceId }));
      const src = await getSource({ actorId: actor, itemId: intent.sourceId });
      if (!src.ok) redirect(pickerHref(channel, errParams(failToSourceError(src))));
      const item = (src.data.item ?? {}) as Record<string, unknown>;
      if (item.archived === true) redirect(pickerHref(channel, { error: "ARCHIVED" }));
      const version = (src.data.content as Record<string, unknown> | undefined)?.version;
      if (typeof version !== "number") redirect(pickerHref(channel, { error: "UNKNOWN", raw: "FAILED" }));
      const made = await createTargetFromSource({ actorId: actor, itemId: intent.sourceId, sourceVersion: version, platform: channel, preview: null });
      if (!made.ok) redirect(pickerHref(channel, errParams(failToSourceError(made))));
      revalidatePath(`/admin/publish/${intent.sourceId}`);
      redirect(`/admin/publish/${intent.sourceId}?notice=draft-made`);
    }
    default:
      redirect(pickerHref(channel, { error: "INVALID_INPUT" }));
  }
}

/** 원문 → 키트 글(사진 고르기 단계의 만들기 단추·다시 시도). 성공하면 키트 편집 화면으로. */
export async function createKitPostAction(formData: FormData): Promise<void> {
  const form = parseKitPostForm(formData);
  const channel = text(formData, "channel");
  if (!form) redirect(isKitChannel(channel) ? pickerHref(channel, { error: "INVALID_INPUT" }) : PUBLISH_NEW);
  const back = (e: SourceError) =>
    // 다시 시도해도 되는 실패는 같은 요청 키로 돌아간다(옮긴 사진 건너뛰기·같은 결과 돌려받기)
    pickerHref(form.channel, { source: form.itemId, ...errParams(e), rk: errorView(e).retry ? form.requestKey : undefined });
  const actor = await actorId();
  if (!actor) redirect(back({ code: "ADMIN_ONLY" }));
  const count = Number(text(formData, "image_count"));
  const choice = parseImageChoice(formData, form.channel, Number.isInteger(count) && count >= 0 ? count : 0);
  if (!choice.ok) redirect(back({ code: "INVALID_INPUT" }));
  // null(아직 안 고름)도 그대로 보낸다: 서버가 IMAGE_CHOICE_REQUIRED로 돌려준다(화면 required와 같은 안내)
  const out = await createKitPost({ actorId: actor, itemId: form.itemId, version: form.version, channel: form.channel, requestKey: form.requestKey, imageChoice: choice.value });
  if (!out.ok) redirect(back(failToSourceError(out)));
  const kitPostId = String((out.data as Record<string, unknown>).kitPostId ?? "");
  if (!KIT_POST_ID_RE.test(kitPostId)) redirect(back({ code: "UNKNOWN", raw: "FAILED" }));
  redirect(kitEditHref(form.channel, kitPostId));
}

/** 허브 초안을 최신 원문으로(두 판 번호 함께). 확인이 필요하면 바뀌는 칸·두 판 번호를 주소로 돌려 확인 칸을 연다. */
export async function refreshTargetAction(formData: FormData): Promise<void> {
  const itemId = text(formData, "source_id");
  const base = UUID_RE.test(itemId) ? `/admin/publish/${itemId}` : "/admin/publish";
  // 덮어쓰기 확인 칸의 [그대로 두기]: 아무것도 바꾸지 않고 확인 칸만 닫는다
  if (text(formData, "intent") === "keep") redirect(base);
  const form = parseRefreshForm(formData);
  if (!form) redirect(`${base}?cs_error=INVALID_INPUT`);
  const actor = await actorId();
  if (!actor) redirect(`${base}?cs_error=ADMIN_ONLY`);
  const out = refreshOutcomeOf(await refreshTarget({ actorId: actor, targetId: form.targetId, expectedTargetVersion: form.expectedTargetVersion, expectedSourceVersion: form.expectedSourceVersion, preview: null, overwriteConfirmed: form.overwriteConfirmed }));
  const q = new URLSearchParams({ cs_target: form.targetId });
  if (out.kind === "done") {
    revalidatePath(base);
    redirect(`${base}?notice=draft-refreshed`);
  }
  if (out.kind === "confirm") {
    q.set("cs_confirm", out.changedKeys.join(","));
    q.set("cs_tv", String(out.targetVersion));
    q.set("cs_sv", String(out.sourceVersion));
  } else {
    q.set("cs_error", out.error.code);
    if (out.error.code === "UNKNOWN" && out.error.raw) q.set("cs_raw", out.error.raw);
  }
  redirect(`${base}?${q.toString()}`);
}

/** 이전 초안으로 되돌리기(지금 초안 판 번호 함께). 되돌리기 전 초안도 서버가 보관한다. */
export async function restoreRevisionAction(formData: FormData): Promise<void> {
  const itemId = text(formData, "source_id");
  const base = UUID_RE.test(itemId) ? `/admin/publish/${itemId}` : "/admin/publish";
  const targetId = text(formData, "target_id");
  // 이전 초안 목록의 단추 이름은 restore_revision(RevisionList)
  const revision = Number(text(formData, "restore_revision") || text(formData, "revision"));
  const expected = Number(text(formData, "expected_target_version"));
  if (!UUID_RE.test(targetId) || !Number.isInteger(revision) || revision < 1 || !Number.isInteger(expected) || expected < 1) redirect(`${base}?cs_error=INVALID_INPUT`);
  const actor = await actorId();
  if (!actor) redirect(`${base}?cs_error=ADMIN_ONLY`);
  const out = await restoreTargetRevision({ actorId: actor, targetId, revision, expectedTargetVersion: expected });
  if (!out.ok) {
    const e = failToSourceError(out);
    redirect(`${base}?${new URLSearchParams({ cs_target: targetId, cs_error: e.code, ...(e.code === "UNKNOWN" && e.raw ? { cs_raw: e.raw } : {}) }).toString()}`);
  }
  revalidatePath(base);
  redirect(`${base}?notice=draft-restored`);
}

/**
 * 키트 글 → 공통 원문(편집 화면 위 띠의 [공통 원문으로 저장]·다시 시도). 성공하면 같은 키트 편집 화면으로 돌아가 띠가 '연결됨'으로 바뀐다.
 * 실패는 키트 편집 주소의 ks_error(모르는 코드는 ks_raw)로, 다시 시도해도 되는 실패만 같은 요청 키(ks_rk)를 돌려준다.
 */
export async function captureKitAction(formData: FormData): Promise<void> {
  const channel = text(formData, "channel");
  const kit = text(formData, "kit_post_id");
  if (!isKitChannel(channel) || !(channel === "wordpress" ? UUID_RE : KIT_POST_ID_RE).test(kit)) redirect(PUBLISH_NEW);
  const edit = kitEditHref(channel, kit);
  const requestKey = text(formData, "request_key");
  const back = (e: SourceError) => {
    const p = new URLSearchParams({ ks_error: e.code });
    if (e.code === "UNKNOWN" && e.raw) p.set("ks_raw", e.raw);
    if (errorView(e).retry && UUID_RE.test(requestKey)) p.set("ks_rk", requestKey);
    return `${edit}?${p.toString()}`;
  };
  if (!UUID_RE.test(requestKey)) redirect(back({ code: "INVALID_INPUT" }));
  const actor = await actorId();
  if (!actor) redirect(back({ code: "ADMIN_ONLY" }));
  const out = await captureKitPost({ actorId: actor, channel, kitPostId: kit, requestKey });
  if (!out.ok) redirect(back(failToSourceError(out)));
  const id = String(((out.data as Record<string, unknown>).item as Record<string, unknown> | undefined)?.id ?? "");
  if (!UUID_RE.test(id)) redirect(back({ code: "UNKNOWN", raw: "FAILED" }));
  revalidatePath(edit);
  redirect(edit);
}
