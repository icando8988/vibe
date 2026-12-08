/**
 * 자료실 — 실제 연결(server-only). 판정·흐름은 core.ts.
 * - 관리자 확인: getViewer()(Supabase Auth 서버 검증 + RLS 하의 본인 프로필·역할)로 로그인 + 승인(approved) + admin.
 * - 읽기(목록·상세·개수·올린 사람 이름): 로그인 세션 클라이언트 → RLS(library_items_owner_read, 본인 자료만)와 열 권한이 그대로 걸린다.
 *   src/lib/supabase/admin.ts 머리말대로 service_role 읽기를 새로 늘리지 않는다.
 * - 쓰기(올리기 예약·완료·고치기·휴지통·영구 삭제)와 storage 서명: service_role. DB 트리거가 불변 조건을 다시 지킨다.
 * - 예외 하나: 매일 정리(cron)는 로그인 세션이 없어 service_role로 만료 행만 읽는다(purgeExpiredLibraryItems).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getViewer } from "@/lib/auth/viewer";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { makeKitCopier, makeKitKeeper } from "./kit-copier";
import { extractDocText } from "./doc-extract";
import {
  LIBRARY_BUCKET,
  LIBRARY_FORMAT_KINDS,
  cancelUpload,
  completeUpload,
  copyToKit,
  readDocText,
  keepFromKit,
  downloadUrl,
  getItem,
  libraryStatus,
  listItems,
  prepareUploads,
  purgeExpired,
  purgeItem,
  renameItem,
  restoreItem,
  trashItem,
  updateItem,
  type AdminCheck,
  type DbError,
  type LibraryDeps,
  type LibraryListQuery,
  type LibraryRepo,
  type LibraryRow,
  type LibraryStorage,
  type OwnedListFilter,
  type Res,
} from "./core";

const COLS =
  "id, status, section, ref_kind, title, description, tags, original_name, ext, kind, mime_type, byte_size, width, height, storage_path, has_thumb, uploaded_by, created_at, updated_at, ready_at, deleted_at";

type PgResult<T> = { data: T | null; error: { code?: string; message?: string } | null; count?: number | null };
const ok = <T>(data: T): Res<T> => ({ ok: true, data });
const err = (e: { code?: string; message?: string } | null | undefined): { ok: false; error: DbError } => ({
  ok: false,
  error: { code: e?.code, message: e?.message },
});

/** 목록 질의 조립(검색어는 core.cleanQuery가 PostgREST 구분 글자를 이미 뺐다) */
function applyListFilter<Q extends {
  eq(c: string, v: unknown): Q; in(c: string, v: readonly string[]): Q; is(c: string, v: null): Q; not(c: string, op: string, v: null): Q;
  contains(c: string, v: string[]): Q; or(f: string): Q; order(c: string, o: { ascending: boolean }): Q; range(a: number, b: number): Q;
}>(q: Q, f: OwnedListFilter): Q {
  // 본인 자료만(DB 읽기 정책과 같은 조건을 한 번 더)
  let x = q.eq("uploaded_by", f.owner).eq("status", "ready");
  x = f.tab === "trash" ? x.not("deleted_at", "is", null) : x.is("deleted_at", null);
  if (f.tab === "general" || f.tab === "reference") x = x.eq("section", f.tab);
  if (f.refKind) x = x.eq("ref_kind", f.refKind);
  if (f.format) x = x.in("kind", LIBRARY_FORMAT_KINDS[f.format]);
  if (f.tag) x = x.contains("tags", [f.tag]);
  if (f.q) {
    const v = f.q;
    x = x.or(`title.ilike.*${v}*,description.ilike.*${v}*,original_name.ilike.*${v}*,tags.cs.{"${v}"}`);
  }
  if (f.sort === "name") x = x.order("title", { ascending: true }).order("created_at", { ascending: false });
  else if (f.sort === "type") x = x.order("kind_rank", { ascending: true }).order("ext", { ascending: true }).order("title", { ascending: true });
  else if (f.sort === "size") x = x.order("byte_size", { ascending: false }).order("created_at", { ascending: false });
  else x = x.order(f.tab === "trash" ? "deleted_at" : "created_at", { ascending: false });
  return x.range(f.offset, f.offset + f.limit - 1);
}

export function makeLibraryRepo(read: SupabaseClient, write: SupabaseClient): LibraryRepo {
  const table = (c: SupabaseClient) => c.from("library_items");
  return {
    async stats() {
      const r = (await read.rpc("library_stats")) as PgResult<Record<string, number>[]>;
      if (r.error) return err(r.error);
      const row = r.data?.[0];
      if (!row) return err({ code: "PGRST116", message: "no stats" });
      return ok(row as never);
    },
    async list(f) {
      const base = table(read).select(COLS, { count: "exact" });
      const r = (await applyListFilter(base as never, f)) as PgResult<LibraryRow[]>;
      return r.error ? err(r.error) : ok({ rows: r.data ?? [], total: r.count ?? 0 });
    },
    async get(id) {
      const r = (await table(read).select(COLS).eq("id", id).maybeSingle()) as PgResult<LibraryRow>;
      return r.error ? err(r.error) : ok(r.data);
    },
    async insertPending(row) {
      const r = (await table(write).insert(row).select(COLS).single()) as PgResult<LibraryRow>;
      return r.error || !r.data ? err(r.error) : ok(r.data);
    },
    async update(id, patch) {
      const r = (await table(write).update(patch).eq("id", id).select(COLS).maybeSingle()) as PgResult<LibraryRow>;
      return r.error ? err(r.error) : ok(r.data);
    },
    async remove(id) {
      const r = (await table(write).delete().eq("id", id).select("id")) as PgResult<{ id: string }[]>;
      return r.error ? err(r.error) : ok((r.data ?? []).length > 0);
    },
    async profileNames(ids) {
      const r = (await read.from("profiles").select("id, display_name").in("id", ids)) as PgResult<{ id: string; display_name: string | null }[]>;
      if (r.error) return err(r.error);
      const out: Record<string, string> = {};
      for (const p of r.data ?? []) if (p.display_name) out[p.id] = p.display_name;
      return ok(out);
    },
    async listExpired(trashedBefore, pendingBefore, limit) {
      const [t, p] = (await Promise.all([
        table(read).select(COLS).lt("deleted_at", trashedBefore).order("deleted_at", { ascending: true }).limit(limit),
        table(read).select(COLS).eq("status", "pending").lt("created_at", pendingBefore).order("created_at", { ascending: true }).limit(limit),
      ])) as [PgResult<LibraryRow[]>, PgResult<LibraryRow[]>];
      if (t.error) return err(t.error);
      if (p.error) return err(p.error);
      return ok([...(t.data ?? []), ...(p.data ?? [])].slice(0, limit));
    },
  };
}

export function makeLibraryStorage(service: SupabaseClient): LibraryStorage {
  const bucket = () => service.storage.from(LIBRARY_BUCKET);
  return {
    async signUpload(path) {
      const r = await bucket().createSignedUploadUrl(path);
      return r.error || !r.data ? err({ message: r.error?.message }) : ok({ signedUrl: r.data.signedUrl });
    },
    async signDownload(paths, ttl, name) {
      if (name && paths.length === 1) {
        const r = await bucket().createSignedUrl(paths[0]!, ttl, { download: name });
        return r.error || !r.data ? err({ message: r.error?.message }) : ok([r.data.signedUrl]);
      }
      const r = await bucket().createSignedUrls(paths, ttl);
      if (r.error || !r.data) return err({ message: r.error?.message });
      return ok(r.data.map((x) => (x.error ? null : x.signedUrl ?? null)));
    },
    async stat(path) {
      const i = path.lastIndexOf("/");
      const folder = i >= 0 ? path.slice(0, i) : "";
      const name = i >= 0 ? path.slice(i + 1) : path;
      const r = await bucket().list(folder, { search: name, limit: 10 });
      if (r.error) return err({ message: r.error.message });
      const hit = (r.data ?? []).find((o) => o.name === name);
      const size = Number((hit?.metadata as { size?: unknown } | null | undefined)?.size);
      return ok(hit && Number.isFinite(size) ? { size } : null);
    },
    async remove(paths) {
      const r = await bucket().remove(paths);
      return r.error ? err({ message: r.error.message }) : ok(true as const);
    },
  };
}

async function resolveApprovedAdmin(): Promise<AdminCheck> {
  const viewer = await getViewer();
  if (viewer.kind === "anonymous") return { ok: false, reason: viewer.reason === "auth_not_configured" ? "not_ready" : "denied" };
  return viewer.approval === "approved" && viewer.roles.includes("admin") ? { ok: true, userId: viewer.userId } : { ok: false, reason: "denied" };
}

export const libraryDeps: LibraryDeps = {
  resolveAdmin: resolveApprovedAdmin,
  async connect() {
    const [read, service] = [await createSupabaseServerClient(), createSupabaseServiceClient()];
    if (!read || !service) return null;
    return { repo: makeLibraryRepo(read as unknown as SupabaseClient, service), storage: makeLibraryStorage(service) };
  },
  now: () => new Date(),
  newId: () => crypto.randomUUID(),
};

// 화면(Server Component)이 직접 부르는 읽기
export const getLibraryStatus = () => libraryStatus(libraryDeps);
export const listLibraryItems = (q?: LibraryListQuery) => listItems(libraryDeps, q);
export const getLibraryItem = (id: string) => getItem(libraryDeps, id);

// 서버 액션(actions.ts)이 부르는 쓰기
export const prepareLibraryUploads = (input: { files?: unknown }) => prepareUploads(libraryDeps, input);
export const completeLibraryUpload = (input: { id?: unknown; width?: unknown; height?: unknown; hasThumb?: unknown }) => completeUpload(libraryDeps, input);
export const cancelLibraryUpload = (input: { id?: unknown }) => cancelUpload(libraryDeps, input);
export const updateLibraryItem = (input: Parameters<typeof updateItem>[1]) => updateItem(libraryDeps, input);
export const renameLibraryItem = (input: { id?: unknown; title?: unknown }) => renameItem(libraryDeps, input);
export const trashLibraryItem = (input: { id?: unknown }) => trashItem(libraryDeps, input);
export const restoreLibraryItem = (input: { id?: unknown }) => restoreItem(libraryDeps, input);
export const purgeLibraryItem = (input: { id?: unknown }) => purgeItem(libraryDeps, input);
export const getLibraryDownloadUrl = (input: { id?: unknown }) => downloadUrl(libraryDeps, input);

/** cron 전용(route가 CRON_SECRET 확인). 키 없으면 not_ready. */
export async function purgeExpiredLibraryItems(now = new Date()) {
  const service = createSupabaseServiceClient();
  if (!service) return { ok: false as const, code: "not_ready" as const };
  return purgeExpired({ repo: makeLibraryRepo(service, service), storage: makeLibraryStorage(service) }, now);
}

/** 자료실 문서 글자(본인 자료만, core.readDocText) — txt·md는 그대로, pdf·docx·pptx·xlsx는 doc-extract로(글감 2단계) */
export async function readLibraryDocText(input: { id?: unknown }) {
  const service = createSupabaseServiceClient();
  if (!service) return { ok: false as const, code: "not_ready" as const };
  return readDocText(libraryDeps, makeKitCopier(service).download, input, extractDocText);
}

/** 자료실 그림을 키트 공개 보관함으로 복사(본인 자료만, core.copyToKit) */
export async function copyLibraryItemToKit(input: { id?: unknown; target?: unknown }) {
  const service = createSupabaseServiceClient();
  if (!service) return { ok: false as const, code: "not_ready" as const };
  return copyToKit(libraryDeps, makeKitCopier(service), input);
}

/** 키트 그림을 자료실(비공개)에 보관(본인 키트 폴더 그림만, core.keepFromKit) — 묶음 D */
export async function keepKitImageInLibrary(input: { url?: unknown }) {
  const service = createSupabaseServiceClient();
  if (!service) return { ok: false as const, code: "not_ready" as const };
  return keepFromKit(libraryDeps, makeKitKeeper(service), input);
}
