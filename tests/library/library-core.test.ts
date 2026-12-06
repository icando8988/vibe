import { describe, expect, it } from "vitest";
import {
  LIBRARY_MAX_FILE_BYTES,
  LIBRARY_THUMB_MAX_BYTES,
  LIBRARY_TYPES,
  cancelUpload,
  cleanOriginalName,
  cleanQuery,
  completeUpload,
  defaultTitle,
  downloadName,
  downloadUrl,
  extOf,
  getItem,
  libraryStatus,
  listItems,
  normalizeListQuery,
  parsePlacement,
  parseTags,
  prepareUploads,
  purgeExpired,
  purgeItem,
  restoreItem,
  trashItem,
  updateItem,
  type AdminCheck,
  type LibraryDeps,
  type LibraryPatch,
  type LibraryRepo,
  type LibraryRow,
  type LibraryStorage,
  type ListFilter,
  type NewPendingRow,
  type Res,
} from "@/server/library/core";

const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const ID = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW = new Date("2026-12-06T12:00:00.000Z");
const QUOTA = 734_003_200;

function row(over: Partial<LibraryRow> = {}): LibraryRow {
  const id = over.id ?? ID(1);
  const ext = over.ext ?? "jpg";
  return {
    id, status: "ready", section: "general", ref_kind: null, title: "사진", description: "", tags: [], original_name: `사진.${ext}`,
    ext, kind: LIBRARY_TYPES[ext]!.kind, mime_type: LIBRARY_TYPES[ext]!.mime, byte_size: 1000, width: null, height: null,
    storage_path: `${id}.${ext}`, has_thumb: false, uploaded_by: ADMIN, created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z", ready_at: "2026-12-01T00:00:00.000Z", deleted_at: null, ...over,
  };
}

/** 메모리 DB·저장소(트리거 규칙 일부를 흉내: 용량·삭제 조건) */
function fakes(init: LibraryRow[] = []) {
  const rows = new Map(init.map((r) => [r.id, { ...r }]));
  const objects = new Map<string, number>();
  const calls: string[] = [];
  let failInsert: string | null = null;
  let failSignUpload = false;
  let failRemove = false;
  const total = () => [...rows.values()].reduce((s, r) => s + r.byte_size, 0);
  const repo: LibraryRepo = {
    async stats() {
      const v = [...rows.values()];
      const live = v.filter((r) => r.status === "ready" && !r.deleted_at);
      return { ok: true, data: { all_count: live.length, general_count: live.filter((r) => r.section === "general").length,
        reference_count: live.filter((r) => r.section === "reference").length, trash_count: v.filter((r) => r.deleted_at).length,
        pending_count: v.filter((r) => r.status === "pending").length, used_bytes: total(), quota_bytes: QUOTA } };
    },
    async list(f: ListFilter) {
      calls.push(`list:${JSON.stringify(f)}`);
      const v = [...rows.values()].filter((r) => r.status === "ready" && (f.tab === "trash" ? !!r.deleted_at : !r.deleted_at));
      return { ok: true, data: { rows: v.slice(f.offset, f.offset + f.limit), total: v.length } };
    },
    async get(id) { return { ok: true, data: rows.get(id) ? { ...rows.get(id)! } : null }; },
    async insertPending(r: NewPendingRow): Promise<Res<LibraryRow>> {
      if (failInsert) return { ok: false, error: { code: "P0001", message: failInsert } };
      if (total() + r.byte_size > QUOTA) return { ok: false, error: { code: "23514", message: "LIBRARY_QUOTA_EXCEEDED" } };
      const full = row({ ...r, status: "pending", ready_at: null, description: "", tags: [], has_thumb: false });
      rows.set(r.id, full);
      return { ok: true, data: { ...full } };
    },
    async update(id, patch: LibraryPatch) {
      calls.push(`update:${id}:${JSON.stringify(patch)}`);
      const cur = rows.get(id);
      if (!cur) return { ok: true, data: null };
      if (patch.byte_size !== undefined && total() - cur.byte_size + patch.byte_size > QUOTA) {
        return { ok: false, error: { code: "23514", message: "LIBRARY_QUOTA_EXCEEDED" } };
      }
      const next = { ...cur, ...patch } as LibraryRow;
      rows.set(id, next);
      return { ok: true, data: { ...next } };
    },
    async remove(id) {
      calls.push(`remove:${id}`);
      const cur = rows.get(id);
      if (cur && cur.status === "ready" && !cur.deleted_at) return { ok: false, error: { code: "23514", message: "LIBRARY_DELETE_NEEDS_TRASH" } };
      return { ok: true, data: rows.delete(id) };
    },
    async profileNames(ids) { return { ok: true, data: Object.fromEntries(ids.map((i) => [i, "주인"])) }; },
    async listExpired(t, p, limit) {
      return { ok: true, data: [...rows.values()].filter((r) => (r.deleted_at && r.deleted_at < t) || (r.status === "pending" && r.created_at < p)).slice(0, limit) };
    },
  };
  const storage: LibraryStorage = {
    async signUpload(path) {
      calls.push(`signUpload:${path}`);
      return failSignUpload ? { ok: false, error: { message: "x" } } : { ok: true, data: { signedUrl: `https://s.test/upload/${path}?token=t` } };
    },
    async signDownload(paths, ttl, name) {
      calls.push(`signDownload:${paths.join("|")}:${ttl}:${name ?? ""}`);
      return { ok: true, data: paths.map((p) => `https://s.test/sign/${p}${name ? `?download=${name}` : ""}`) };
    },
    async stat(path) { return { ok: true, data: objects.has(path) ? { size: objects.get(path)! } : null }; },
    async remove(paths) {
      calls.push(`storageRemove:${paths.join("|")}`);
      if (failRemove) return { ok: false, error: { message: "x" } };
      for (const p of paths) objects.delete(p);
      return { ok: true, data: true };
    },
  };
  let n = 100;
  const deps = (admin: AdminCheck = { ok: true, userId: ADMIN }, connected = true): LibraryDeps => ({
    resolveAdmin: async () => admin,
    connect: async () => (connected ? { repo, storage } : null),
    now: () => NOW,
    newId: () => ID(++n),
  });
  return {
    rows, objects, calls, repo, storage, deps,
    set: { failInsert: (m: string | null) => (failInsert = m), failSignUpload: (v: boolean) => (failSignUpload = v), failRemove: (v: boolean) => (failRemove = v) },
  };
}

describe("순수 도움 함수", () => {
  it("원본 이름: 경로 조각·제어 문자 제거, 255자", () => {
    expect(cleanOriginalName("C:\\fakepath\\여행 사진.JPG")).toBe("여행 사진.JPG");
    expect(cleanOriginalName("../../a\u0000b.gpx")).toBe("a_b.gpx");
    expect(cleanOriginalName("  ")).toBeNull();
    expect(cleanOriginalName(5)).toBeNull();
    expect(Array.from(cleanOriginalName("가".repeat(300) + ".pdf")!).length).toBe(255);
  });

  it("확장자: 소문자로, 목록 밖·점 없음·숨김 파일은 null", () => {
    expect(extOf("길.GPX")).toBe("gpx");
    expect(extOf("a.tar.gz")).toBeNull();
    expect(extOf("a.exe")).toBeNull();
    expect(extOf("noext")).toBeNull();
    expect(extOf(".gpx")).toBeNull();
    expect(extOf("a.")).toBeNull();
  });

  it("제목 기본값과 내려받기 이름", () => {
    expect(defaultTitle("  유럽   일주.gpx")).toBe("유럽 일주");
    expect(defaultTitle(".gpx")).toBe(".gpx");
    expect(defaultTitle("   .pdf")).toBe("제목 없음");
    expect(downloadName({ title: 'a/b:c*"d', ext: "pdf" })).toBe("a_b_c__d.pdf");
  });

  it("태그: 다듬기·중복(대소문자 무시) 제거, 10개·30자 넘으면 null", () => {
    expect(parseTags([" 유럽 ", "Map", "map", "", "  "])).toEqual(["유럽", "Map"]);
    expect(parseTags("지도, 여행,지도")).toEqual(["지도", "여행"]);
    expect(parseTags(undefined)).toEqual([]);
    expect(parseTags(Array.from({ length: 11 }, (_, i) => `t${i}`))).toBeNull();
    expect(parseTags(["가".repeat(31)])).toBeNull();
    expect(parseTags([1])).toBeNull();
  });

  it("구분·종류 짝", () => {
    expect(parsePlacement("general", undefined)).toEqual({ section: "general", ref_kind: null });
    expect(parsePlacement("general", "map")).toBeNull();
    expect(parsePlacement("reference", undefined)).toEqual({ section: "reference", ref_kind: "other" });
    expect(parsePlacement("reference", "trip_photo")).toEqual({ section: "reference", ref_kind: "trip_photo" });
    expect(parsePlacement("reference", "video")).toBeNull();
    expect(parsePlacement("x", null)).toBeNull();
  });

  it("검색어는 PostgREST 구분 글자를 빼고, 목록 질의는 기본값·상한으로", () => {
    expect(cleanQuery("a,b(c){d}*e%f\\g\"h")).toBe("a b c d e f g h");
    expect(cleanQuery("   ")).toBeNull();
    expect(normalizeListQuery(undefined)).toEqual({ tab: "all", refKind: null, tag: null, q: null, sort: "latest", offset: 0, limit: 24 });
    expect(normalizeListQuery({ tab: "trash", sort: "size", page: 3, pageSize: 500, refKind: "map", tag: " 유럽 " }))
      .toEqual({ tab: "trash", refKind: "map", tag: "유럽", q: null, sort: "size", offset: 200, limit: 100 });
    expect(normalizeListQuery({ tab: "general", refKind: "map" }).refKind).toBeNull();
    expect(normalizeListQuery({ tab: "x" as never, page: -1 })).toMatchObject({ tab: "all", offset: 0 });
  });
});

describe("권한·준비 상태", () => {
  it("승인 관리자가 아니면 모든 기능이 denied, 저장소가 없으면 not_ready", async () => {
    const f = fakes([row()]);
    const denied = f.deps({ ok: false, reason: "denied" });
    for (const r of [
      await listItems(denied), await getItem(denied, ID(1)), await prepareUploads(denied, { files: [{ name: "a.jpg", size: 1, section: "general" }] }),
      await completeUpload(denied, { id: ID(1) }), await cancelUpload(denied, { id: ID(1) }), await updateItem(denied, { id: ID(1) }),
      await trashItem(denied, { id: ID(1) }), await restoreItem(denied, { id: ID(1) }), await purgeItem(denied, { id: ID(1) }), await downloadUrl(denied, { id: ID(1) }),
    ]) expect(r).toEqual({ ok: false, code: "denied" });
    expect(f.calls).toEqual([]); // 저장소·DB에 한 번도 닿지 않음
    expect(await listItems(f.deps({ ok: true, userId: ADMIN }, false))).toEqual({ ok: false, code: "not_ready" });
  });

  it("상태 판정: 설정 없음·거부·설치 전·준비됨", async () => {
    const f = fakes();
    expect(await libraryStatus(f.deps({ ok: false, reason: "not_ready" }))).toEqual({ ready: false, reason: "not_configured" });
    expect(await libraryStatus(f.deps({ ok: false, reason: "denied" }))).toEqual({ ready: false, reason: "denied" });
    expect(await libraryStatus(f.deps({ ok: true, userId: ADMIN }, false))).toEqual({ ready: false, reason: "not_configured" });
    expect(await libraryStatus(f.deps())).toEqual({ ready: true });
    f.repo.stats = async () => ({ ok: false, error: { code: "PGRST205", message: "Could not find the table" } });
    expect(await libraryStatus(f.deps())).toEqual({ ready: false, reason: "not_installed" });
    expect(await listItems(f.deps())).toEqual({ ok: false, code: "not_installed" });
  });
});

describe("목록·상세", () => {
  it("목록: 개수·사용량·올린 사람 이름, 미리보기 있는 것만 한 번에 서명", async () => {
    const f = fakes([row({ id: ID(1), has_thumb: true }), row({ id: ID(2), ext: "gpx", section: "reference", ref_kind: "map" }), row({ id: ID(3), deleted_at: "2026-12-05T00:00:00.000Z" })]);
    const r = await listItems(f.deps(), { tab: "all" });
    if (!r.ok) throw new Error(r.code);
    expect(r.counts).toEqual({ all: 2, general: 1, reference: 1, trash: 1 });
    expect(r.usage).toEqual({ usedBytes: 3000, quotaBytes: QUOTA });
    expect(r.items.map((i) => [i.id, i.thumbUrl])).toEqual([[ID(1), `https://s.test/sign/thumbs/${ID(1)}.webp`], [ID(2), null]]);
    expect(r.items[0]!.uploadedBy).toEqual({ id: ADMIN, name: "주인" });
    expect(f.calls.filter((c) => c.startsWith("signDownload"))).toEqual([`signDownload:thumbs/${ID(1)}.webp:600:`]);
    const trash = await listItems(f.deps(), { tab: "trash" });
    if (!trash.ok) throw new Error(trash.code);
    expect(trash.items[0]!.purgeAt).toBe("2027-01-04T00:00:00.000Z");
  });

  it("상세: jpg는 원본 미리보기, gpx는 없음, 올리는 중·잘못된 id는 not_found·invalid_input", async () => {
    const f = fakes([row({ id: ID(1) }), row({ id: ID(2), ext: "gpx" }), row({ id: ID(3), status: "pending", ready_at: null })]);
    expect(await getItem(f.deps(), ID(1))).toMatchObject({ ok: true, previewUrl: `https://s.test/sign/${ID(1)}.jpg` });
    expect(await getItem(f.deps(), ID(2))).toMatchObject({ ok: true, previewUrl: null });
    expect(await getItem(f.deps(), ID(3))).toEqual({ ok: false, code: "not_found" });
    expect(await getItem(f.deps(), "../etc")).toEqual({ ok: false, code: "invalid_input" });
  });
});

describe("올리기", () => {
  it("준비: 형식·크기·개수·입력 검사, 통과한 것만 pending 행+서명 주소, 그림만 미리보기 주소", async () => {
    const f = fakes();
    const r = await prepareUploads(f.deps(), {
      files: [
        { clientKey: "a", name: "여행.JPG", size: 2000, section: "reference", refKind: "trip_photo" },
        { clientKey: "b", name: "길.gpx", size: 500, section: "reference", refKind: "map" },
        { clientKey: "c", name: "virus.exe", size: 10, section: "general" },
        { clientKey: "d", name: "큰.zip", size: LIBRARY_MAX_FILE_BYTES + 1, section: "general" },
        { clientKey: "e", name: "a.pdf", size: 0, section: "general" },
        { clientKey: "f", name: "a.pdf", size: 10, section: "general", refKind: "map" },
        { clientKey: "a", name: "dup.pdf", size: 10, section: "general" },
        { clientKey: "g", name: "사진.heic", size: 10, section: "general" },
      ],
    });
    if (!r.ok) throw new Error(r.code);
    expect(r.uploads.map((u) => [u.clientKey, u.contentType, !!u.thumb])).toEqual([
      ["a", "image/jpeg", true], ["b", "application/gpx+xml", false], ["g", "image/heic", false],
    ]);
    expect(r.rejected).toEqual([
      { clientKey: "c", code: "unsupported_type" }, { clientKey: "d", code: "too_large" }, { clientKey: "e", code: "invalid_input" },
      { clientKey: "f", code: "invalid_input" }, { clientKey: "a#6", code: "invalid_input" },
    ]);
    const a = f.rows.get(r.uploads[0]!.id)!;
    expect(a).toMatchObject({ status: "pending", title: "여행", ext: "jpg", storage_path: `${a.id}.jpg`, uploaded_by: ADMIN, byte_size: 2000 });
    expect(r.uploads[0]!.signedUrl).toContain(`${a.id}.jpg`);
  });

  it("준비: 11개는 too_many_files, 빈 목록은 invalid_input, 용량 넘으면 그 파일만 quota_exceeded", async () => {
    const f = fakes([row({ byte_size: QUOTA - 100 })]);
    const files = Array.from({ length: 11 }, (_, i) => ({ name: `${i}.pdf`, size: 1, section: "general" }));
    expect(await prepareUploads(f.deps(), { files })).toEqual({ ok: false, code: "too_many_files" });
    expect(await prepareUploads(f.deps(), { files: [] })).toEqual({ ok: false, code: "invalid_input" });
    const r = await prepareUploads(f.deps(), { files: [{ clientKey: "x", name: "a.pdf", size: 101, section: "general" }, { clientKey: "y", name: "b.pdf", size: 100, section: "general" }] });
    expect(r).toMatchObject({ ok: true, rejected: [{ clientKey: "x", code: "quota_exceeded" }] });
  });

  it("준비: 서명 실패면 예약 행을 지운다", async () => {
    const f = fakes();
    f.set.failSignUpload(true);
    const r = await prepareUploads(f.deps(), { files: [{ clientKey: "x", name: "a.pdf", size: 10, section: "general" }] });
    expect(r).toEqual({ ok: true, uploads: [], rejected: [{ clientKey: "x", code: "storage_error" }] });
    expect(f.rows.size).toBe(0);
  });

  it("완료: 실제 크기로 ready, 가로세로는 그림만, 미리보기는 300KB 이하만 인정", async () => {
    const f = fakes([row({ id: ID(1), status: "pending", ready_at: null, byte_size: 2000 }), row({ id: ID(2), ext: "gpx", status: "pending", ready_at: null })]);
    f.objects.set(`${ID(1)}.jpg`, 1900);
    f.objects.set(`thumbs/${ID(1)}.webp`, LIBRARY_THUMB_MAX_BYTES);
    const r = await completeUpload(f.deps(), { id: ID(1), width: 4000, height: 3000, hasThumb: true });
    expect(r).toMatchObject({ ok: true, item: { byteSize: 1900, width: 4000, height: 3000, hasThumb: true } });
    f.objects.set(`${ID(2)}.gpx`, 10);
    expect(await completeUpload(f.deps(), { id: ID(2), width: 5, height: 5, hasThumb: true })).toMatchObject({ ok: true, item: { width: null, height: null, hasThumb: false } });
  });

  it("완료: 큰 미리보기는 지우고 hasThumb=false", async () => {
    const f = fakes([row({ id: ID(1), status: "pending", ready_at: null })]);
    f.objects.set(`${ID(1)}.jpg`, 100);
    f.objects.set(`thumbs/${ID(1)}.webp`, LIBRARY_THUMB_MAX_BYTES + 1);
    expect(await completeUpload(f.deps(), { id: ID(1), hasThumb: true })).toMatchObject({ ok: true, item: { hasThumb: false } });
    expect(f.objects.has(`thumbs/${ID(1)}.webp`)).toBe(false);
  });

  it("완료: hasThumb=false·그림 아님이면 이미 올라간 미리보기 파일을 지운다(합계 밖 누수 방지)", async () => {
    const f = fakes([row({ id: ID(1), status: "pending", ready_at: null }), row({ id: ID(2), ext: "pdf", status: "pending", ready_at: null })]);
    f.objects.set(`${ID(1)}.jpg`, 100);
    f.objects.set(`thumbs/${ID(1)}.webp`, 1000);
    expect(await completeUpload(f.deps(), { id: ID(1), hasThumb: false })).toMatchObject({ ok: true, item: { hasThumb: false } });
    expect(f.objects.has(`thumbs/${ID(1)}.webp`)).toBe(false);
    expect(f.objects.has(`${ID(1)}.jpg`)).toBe(true);
    f.objects.set(`${ID(2)}.pdf`, 100);
    f.objects.set(`thumbs/${ID(2)}.webp`, 1000); // 서명 안 줬지만 누가 올렸다고 가정
    expect(await completeUpload(f.deps(), { id: ID(2), hasThumb: true })).toMatchObject({ ok: true, item: { hasThumb: false } });
    expect(f.objects.has(`thumbs/${ID(2)}.webp`)).toBe(false);
  });

  it("완료: 인정한 미리보기는 지우지 않는다", async () => {
    const f = fakes([row({ id: ID(1), status: "pending", ready_at: null })]);
    f.objects.set(`${ID(1)}.jpg`, 100);
    f.objects.set(`thumbs/${ID(1)}.webp`, 1000);
    await completeUpload(f.deps(), { id: ID(1), hasThumb: true });
    expect(f.objects.has(`thumbs/${ID(1)}.webp`)).toBe(true);
  });

  it("취소·영구 삭제·매일 정리 모두 미리보기 파일까지 지운다", async () => {
    const f = fakes([
      row({ id: ID(1), status: "pending", ready_at: null }),
      row({ id: ID(2), has_thumb: true, deleted_at: "2026-12-05T00:00:00.000Z" }),
      row({ id: ID(3), has_thumb: false, deleted_at: "2026-11-01T00:00:00.000Z" }),
    ]);
    for (const i of [1, 2, 3]) {
      f.objects.set(`${ID(i)}.jpg`, 100);
      f.objects.set(`thumbs/${ID(i)}.webp`, 1000); // ID(3)은 has_thumb=false인데 남은 미리보기
    }
    await cancelUpload(f.deps(), { id: ID(1) });
    await purgeItem(f.deps(), { id: ID(2) });
    await purgeExpired({ repo: f.repo, storage: f.storage }, NOW);
    expect([...f.objects.keys()]).toEqual([]);
    expect(f.rows.size).toBe(0);
  });

  it("완료: 저장소에 없으면 upload_missing, 50MB 넘으면 too_large — 둘 다 행·객체 정리", async () => {
    const f = fakes([row({ id: ID(1), status: "pending", ready_at: null }), row({ id: ID(2), status: "pending", ready_at: null })]);
    expect(await completeUpload(f.deps(), { id: ID(1) })).toEqual({ ok: false, code: "upload_missing" });
    f.objects.set(`${ID(2)}.jpg`, LIBRARY_MAX_FILE_BYTES + 1);
    expect(await completeUpload(f.deps(), { id: ID(2) })).toEqual({ ok: false, code: "too_large" });
    expect(f.rows.size).toBe(0);
    expect(f.objects.size).toBe(0);
  });

  it("완료: 신고보다 커서 용량을 넘으면 quota_exceeded로 치운다, ready는 다시 완료 불가", async () => {
    const f = fakes([row({ id: ID(9), byte_size: QUOTA - 1000 }), row({ id: ID(1), status: "pending", ready_at: null, byte_size: 500 })]);
    f.objects.set(`${ID(1)}.jpg`, 2000);
    expect(await completeUpload(f.deps(), { id: ID(1) })).toEqual({ ok: false, code: "quota_exceeded" });
    expect(f.rows.has(ID(1))).toBe(false);
    expect(await completeUpload(f.deps(), { id: ID(9) })).toEqual({ ok: false, code: "not_found" });
  });

  it("취소: pending만 지우고 ready는 not_found", async () => {
    const f = fakes([row({ id: ID(1), status: "pending", ready_at: null }), row({ id: ID(2) })]);
    expect(await cancelUpload(f.deps(), { id: ID(1) })).toEqual({ ok: true });
    expect(await cancelUpload(f.deps(), { id: ID(2) })).toEqual({ ok: false, code: "not_found" });
    expect(f.rows.has(ID(2))).toBe(true);
  });
});

describe("고치기·휴지통·영구 삭제·내려받기", () => {
  it("고치기: 정상 값은 반영, 잘못된 값은 invalid_input(DB에 닿지 않음)", async () => {
    const f = fakes([row({ id: ID(1) })]);
    const r = await updateItem(f.deps(), { id: ID(1), title: "  새  이름 ", description: "줄\r\n바꿈", tags: "유럽, 지도", section: "reference", refKind: "map" });
    expect(r).toMatchObject({ ok: true, item: { title: "새 이름", description: "줄\n바꿈", tags: ["유럽", "지도"], section: "reference", refKind: "map" } });
    const before = f.calls.length;
    for (const bad of [{ title: "" }, { title: "가".repeat(121) }, { description: "가".repeat(2001) }, { tags: Array(11).fill("x").map((x, i) => x + i) }, { section: "general", refKind: "map" }]) {
      expect(await updateItem(f.deps(), { id: ID(1), title: "t", section: "general", ...bad })).toEqual({ ok: false, code: "invalid_input" });
    }
    expect(f.calls.slice(before).some((c) => c.startsWith("update"))).toBe(false);
  });

  it("휴지통 넣기·되살리기는 두 번 눌러도 같은 결과", async () => {
    const f = fakes([row({ id: ID(1) })]);
    expect(await trashItem(f.deps(), { id: ID(1) })).toEqual({ ok: true });
    expect(f.rows.get(ID(1))!.deleted_at).toBe(NOW.toISOString());
    expect(await trashItem(f.deps(), { id: ID(1) })).toEqual({ ok: true });
    expect(await restoreItem(f.deps(), { id: ID(1) })).toEqual({ ok: true });
    expect(f.rows.get(ID(1))!.deleted_at).toBeNull();
    expect(await restoreItem(f.deps(), { id: ID(1) })).toEqual({ ok: true });
  });

  it("영구 삭제: 휴지통이 아니면 not_in_trash, 저장소 삭제 실패면 행을 남긴다, 성공하면 본파일·미리보기 함께", async () => {
    const f = fakes([row({ id: ID(1) }), row({ id: ID(2), deleted_at: "2026-12-05T00:00:00.000Z" })]);
    expect(await purgeItem(f.deps(), { id: ID(1) })).toEqual({ ok: false, code: "not_in_trash" });
    f.set.failRemove(true);
    expect(await purgeItem(f.deps(), { id: ID(2) })).toEqual({ ok: false, code: "storage_error" });
    expect(f.rows.has(ID(2))).toBe(true);
    f.set.failRemove(false);
    expect(await purgeItem(f.deps(), { id: ID(2) })).toEqual({ ok: true });
    expect(f.rows.has(ID(2))).toBe(false);
    expect(f.calls).toContain(`storageRemove:${ID(2)}.jpg|thumbs/${ID(2)}.webp`);
  });

  it("내려받기: 10분 서명, 이름은 제목.확장자", async () => {
    const f = fakes([row({ id: ID(1), title: "유럽 일주", ext: "gpx" })]);
    expect(await downloadUrl(f.deps(), { id: ID(1) })).toEqual({ ok: true, url: `https://s.test/sign/${ID(1)}.gpx?download=유럽 일주.gpx` });
  });
});

describe("매일 정리", () => {
  it("휴지통 30일 지난 것과 24시간 지난 pending만 지우고, 저장소 실패 건은 남긴다", async () => {
    const f = fakes([
      row({ id: ID(1), deleted_at: "2026-11-05T00:00:00.000Z" }), // 31일 전
      row({ id: ID(2), deleted_at: "2026-11-20T00:00:00.000Z" }), // 16일 전
      row({ id: ID(3), status: "pending", ready_at: null, created_at: "2026-12-05T10:00:00.000Z" }), // 26시간 전
      row({ id: ID(4), status: "pending", ready_at: null, created_at: "2026-12-06T10:00:00.000Z" }), // 2시간 전
      row({ id: ID(5) }),
    ]);
    expect(await purgeExpired({ repo: f.repo, storage: f.storage }, NOW)).toEqual({ ok: true, purged: 2, failed: 0 });
    expect([...f.rows.keys()].sort()).toEqual([ID(2), ID(4), ID(5)]);
    const g = fakes([row({ id: ID(1), deleted_at: "2026-11-01T00:00:00.000Z" })]);
    g.set.failRemove(true);
    expect(await purgeExpired({ repo: g.repo, storage: g.storage }, NOW)).toEqual({ ok: true, purged: 0, failed: 1 });
    expect(g.rows.size).toBe(1);
  });
});
