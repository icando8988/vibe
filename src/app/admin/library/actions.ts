"use server";
/**
 * 자료실 서버 액션(Backend 소유). 화면(page·부품·design.css·상단 메뉴)은 Design 담당.
 * - 인자는 객체 하나, 돌려주는 값은 { ok: true, ... } | { ok: false, code }. 화면 문구는 LIBRARY_ERROR_TEXT[code].
 * - 관리자 확인·검증은 src/server/library/core.ts가 모든 액션 첫 줄에서 한다(여기서 따로 하지 않음).
 * - 성공하면 목록·상세를 다시 그리게 revalidatePath.
 */
import { revalidatePath } from "next/cache";
import {
  cancelLibraryUpload,
  completeLibraryUpload,
  getLibraryDownloadUrl,
  prepareLibraryUploads,
  purgeLibraryItem,
  renameLibraryItem,
  restoreLibraryItem,
  trashLibraryItem,
  updateLibraryItem,
} from "@/server/library/service";

function refresh(id?: unknown) {
  revalidatePath("/admin/library");
  if (typeof id === "string") revalidatePath(`/admin/library/${id}`);
}

/** 올리기 준비: 파일마다 서명 업로드 주소(브라우저가 XHR PUT으로 직접 올림). 목록은 완료 뒤에 바뀌므로 여기서는 다시 그리지 않는다. */
export async function prepareLibraryUploadsAction(input: { files: { clientKey: string; name: string; size: number; section: string; refKind?: string | null }[] }) {
  return prepareLibraryUploads(input);
}

export async function completeLibraryUploadAction(input: { id: string; width?: number | null; height?: number | null; hasThumb?: boolean }) {
  const r = await completeLibraryUpload(input);
  if (r.ok) refresh();
  return r;
}

export async function cancelLibraryUploadAction(input: { id: string }) {
  return cancelLibraryUpload(input);
}

export async function updateLibraryItemAction(input: {
  id: string;
  title: string;
  description?: string;
  tags?: string[] | string;
  section: string;
  refKind?: string | null;
}) {
  const r = await updateLibraryItem(input);
  if (r.ok) refresh(input.id);
  return r;
}

/** 목록에서 이름만 바꾸기(확장자는 그대로) */
export async function renameLibraryItemAction(input: { id: string; title: string }) {
  const r = await renameLibraryItem(input);
  if (r.ok) refresh(input.id);
  return r;
}

export async function trashLibraryItemAction(input: { id: string }) {
  const r = await trashLibraryItem(input);
  if (r.ok) refresh(input.id);
  return r;
}

export async function restoreLibraryItemAction(input: { id: string }) {
  const r = await restoreLibraryItem(input);
  if (r.ok) refresh(input.id);
  return r;
}

export async function purgeLibraryItemAction(input: { id: string }) {
  const r = await purgeLibraryItem(input);
  if (r.ok) refresh(input.id);
  return r;
}

/** 내려받기 주소(10분). 화면은 받은 url로 이동하거나 a[href]로 연다. */
export async function getLibraryDownloadUrlAction(input: { id: string }) {
  return getLibraryDownloadUrl(input);
}
