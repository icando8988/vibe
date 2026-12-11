/**
 * 공통 원문 관리자 서버 함수(source-api.ts)와 보관함 연결(source-storage.ts). 가짜 DB·가짜 보관함만.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as api from "@/server/publish-hub/source-api";
import { buildCommonSourceStorage, canRead, canWrite, type BucketApi } from "@/server/publish-hub/source-storage";

const A = "00000000-0000-4000-8000-0000000000a1";
const ITEM = "00000000-0000-4000-8000-0000000000b1";
const TGT = "00000000-0000-4000-8000-0000000000c1";
const KEY = "00000000-0000-4000-9000-000000000001";
type Call = { fn: string; args: Record<string, unknown> };

function fakeDb(reply: (c: Call) => { data: unknown; error: unknown }) {
  const calls: Call[] = [];
  const client = { rpc: async (fn: string, args: Record<string, unknown>) => { const c = { fn, args }; calls.push(c); return reply(c); } };
  return { calls, deps: { getClient: () => client, storage: () => null } as api.SourceApiDeps };
}
const ok = (d: Record<string, unknown>) => ({ data: { ok: true, ...d }, error: null });
const dbFail = (code: string, extra: Record<string, unknown> = {}) => ({ data: { ok: false, code, message: "DB 문장", ...extra }, error: null });

describe("공통 원문 서버 함수: DB 호출과 결과", () => {
  it("원문 저장: 인자 이름 그대로, 성공은 ok만 뺀 DB 응답", async () => {
    const { calls, deps } = fakeDb(() => ok({ item: { id: ITEM, version: 1 }, replayed: false }));
    const r = await api.saveSource(deps, {
      actorId: A, itemId: null, expectedVersion: null, requestKey: KEY, originChannel: "hub", originRef: null,
      title: "제목", bodyHtml: "<p>본문</p>", summary: "", tags: ["여행"], images: [{ path: "hub/x.jpg", alt: "" }], coverIndex: 0, linkUrl: null,
    });
    expect(r).toEqual({ ok: true, data: { item: { id: ITEM, version: 1 }, replayed: false } });
    expect(calls[0]).toMatchObject({ fn: "publish_hub_save_source", args: { p_actor_id: A, p_item_id: null, p_expected_version: null, p_request_key: KEY, p_origin_channel: "hub", p_cover_index: 0 } });
  });

  it("DB 오류 코드는 바꾸지 않고 그대로 넘긴다", async () => {
    for (const code of ["REQUEST_KEY_REUSED", "LINK_EXISTS", "ARCHIVED", "VERSION_CONFLICT", "TARGET_LOCKED", "IMAGE_MISSING", "CONFLICT", "NOT_FOUND"]) {
      const { deps } = fakeDb(() => dbFail(code));
      expect(await api.createTargetFromSource(deps, { actorId: A, itemId: ITEM, sourceVersion: 2, platform: "tistory", preview: null })).toEqual({ ok: false, code, message: "DB 문장" });
    }
  });

  it("NEEDS_CONFIRM: 바뀌는 칸과 두 판 번호를 confirm으로, 판 번호가 빠지면 confirm 없음", async () => {
    const full = fakeDb(() => dbFail("NEEDS_CONFIRM", { changed_keys: ["title", "content_html"], target_version: 4, source_version: 3 }));
    const input = { actorId: A, targetId: TGT, expectedTargetVersion: 4, expectedSourceVersion: 3, preview: null, overwriteConfirmed: false };
    expect(await api.refreshTarget(full.deps, input)).toEqual({
      ok: false, code: "NEEDS_CONFIRM", message: "DB 문장", confirm: { changedKeys: ["title", "content_html"], targetVersion: 4, sourceVersion: 3 },
    });
    expect(full.calls[0]!.args).toMatchObject({ p_expected_target_version: 4, p_expected_source_version: 3, p_overwrite_confirmed: false });
    const partial = fakeDb(() => dbFail("NEEDS_CONFIRM", { changed_keys: ["title"], target_version: 4 }));
    const r = await api.refreshTarget(partial.deps, input);
    expect(r.ok === false && r.code).toBe("NEEDS_CONFIRM");
    expect(r.ok === false && r.confirm).toBeUndefined();
  });

  it("갱신은 두 판 번호가 다 있어야 보낸다", async () => {
    const { calls, deps } = fakeDb(() => ok({ target: {} }));
    expect(await api.refreshTarget(deps, { actorId: A, targetId: TGT, expectedTargetVersion: 4, expectedSourceVersion: 0, preview: null, overwriteConfirmed: true })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(calls).toHaveLength(0);
  });

  it("목록 커서는 두 값을 함께, 하나만이면 보내지 않음. next_cursor 두 값 그대로", async () => {
    const { calls, deps } = fakeDb(() => ok({ sources: [{ id: ITEM }], next_cursor: { updated_at: "2026-12-10T00:00:00Z", id: ITEM } }));
    const r = await api.listSources(deps, { actorId: A, limit: 1, cursor: { updatedAt: "2026-12-10T01:00:00Z", id: ITEM } });
    expect(r).toEqual({ ok: true, data: { sources: [{ id: ITEM }], next_cursor: { updated_at: "2026-12-10T00:00:00Z", id: ITEM } } });
    expect(calls[0]!.args).toMatchObject({ p_limit: 1, p_cursor_updated_at: "2026-12-10T01:00:00Z", p_cursor_id: ITEM, p_query: null });
    expect(await api.listSources(deps, { actorId: A, cursor: { updatedAt: "", id: ITEM } })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await api.listSources(deps, { actorId: A, cursor: { updatedAt: "2026-12-10T01:00:00Z", id: "x" } })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await api.listSources(deps, { actorId: A, limit: 101 })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(calls).toHaveLength(1);
  });

  it("상세·이전 초안·되돌리기·키트 연결: 인자 이름과 응답 모양", async () => {
    const { calls, deps } = fakeDb((c) =>
      c.fn === "publish_hub_get_source" ? ok({ item: {}, content: {}, versions: [] })
      : c.fn === "publish_hub_list_target_revisions" ? ok({ revisions: [] })
      : c.fn === "publish_hub_get_kit_link" ? ok({ linked: false })
      : ok({ target: { id: TGT }, saved_revision: 2 }));
    expect((await api.getSource(deps, { actorId: A, itemId: ITEM })).ok).toBe(true);
    expect((await api.listTargetRevisions(deps, { actorId: A, targetId: TGT })).ok).toBe(true);
    expect(await api.restoreTargetRevision(deps, { actorId: A, targetId: TGT, revision: 1, expectedTargetVersion: 5 })).toEqual({ ok: true, data: { target: { id: TGT }, saved_revision: 2 } });
    expect(await api.getKitLink(deps, { actorId: A, channel: "threads", kitPostId: "123" })).toEqual({ ok: true, data: { linked: false } });
    expect(calls.map((c) => c.fn)).toEqual(["publish_hub_get_source", "publish_hub_list_target_revisions", "publish_hub_restore_target_revision", "publish_hub_get_kit_link"]);
    expect(calls[0]!.args).toEqual({ p_actor_id: A, p_item_id: ITEM, p_version: null });
    expect(calls[2]!.args).toEqual({ p_actor_id: A, p_target_id: TGT, p_revision: 1, p_expected_target_version: 5 });
    expect(await api.getKitLink(deps, { actorId: A, channel: "tistory", kitPostId: "1" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });

  it("편집 띠 연결 조회: 남의 글·없는 글(DB NOT_FOUND)은 원문 정보 없이 NOT_FOUND 그대로, 관리자 아님은 DENIED", async () => {
    const nf = fakeDb(() => dbFail("NOT_FOUND"));
    expect(await api.getKitLink(nf.deps, { actorId: A, channel: "instagram", kitPostId: ITEM })).toEqual({ ok: false, code: "NOT_FOUND", message: "DB 문장" });
    const denied = fakeDb(() => ({ data: null, error: { code: "42501", message: "actor is not an approved distribution admin" } }));
    expect(await api.getKitLink(denied.deps, { actorId: A, channel: "naver_blog", kitPostId: "123" })).toMatchObject({ ok: false, code: "DENIED" });
  });

  it("관리자 아님(42501)은 DENIED, 그 밖의 DB 오류·모양 이상은 FAILED, 연결 없음은 NOT_CONFIGURED", async () => {
    const denied = fakeDb(() => ({ data: null, error: { code: "42501" } }));
    expect(await api.getSource(denied.deps, { actorId: A, itemId: ITEM })).toMatchObject({ ok: false, code: "DENIED" });
    const broken = fakeDb(() => ({ data: null, error: { code: "XX000" } }));
    expect(await api.getSource(broken.deps, { actorId: A, itemId: ITEM })).toMatchObject({ ok: false, code: "FAILED" });
    const odd = fakeDb(() => ok({ item: {} })); // content·versions 빠짐
    expect(await api.getSource(odd.deps, { actorId: A, itemId: ITEM })).toMatchObject({ ok: false, code: "FAILED" });
    expect(await api.getSource({ getClient: () => null, storage: () => null }, { actorId: A, itemId: ITEM })).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
    // 관리자 번호 모양이 틀리면 DB를 부르지 않고 DENIED
    expect(await api.getSource(broken.deps, { actorId: "x", itemId: ITEM })).toMatchObject({ ok: false, code: "DENIED" });
  });
});

// ---------------------------------------------------------------- 보관함 연결
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const OWNER = "00000000-0000-4000-8000-0000000000a1";
const ORIGIN = "https://abcdefgh.supabase.co";
function fakeBuckets(opts: { failFirst?: number; notFound?: boolean } = {}) {
  const files = new Map<string, Uint8Array>();
  const log: string[] = [];
  let fails = opts.failFirst ?? 0;
  const bucket = (name: string): BucketApi => ({
    download: async (path) => {
      log.push(`get ${name}/${path}`);
      if (fails > 0) { fails--; return { data: null, error: { statusCode: 500, message: "busy" } }; }
      const b = files.get(`${name}/${path}`);
      if (!b) return { data: null, error: { statusCode: 404, message: "Object not found" } };
      return { data: { size: b.length, arrayBuffer: async () => b.slice().buffer }, error: null };
    },
    upload: async (path, body) => {
      log.push(`put ${name}/${path}`);
      if (fails > 0) { fails--; return { error: { statusCode: 500, message: "busy" } }; }
      if (files.has(`${name}/${path}`)) return { error: { statusCode: 409, message: "The resource already exists" } };
      files.set(`${name}/${path}`, body);
      return { error: null };
    },
  });
  return { files, log, deps: buildCommonSourceStorage({ getClient: () => null, origin: () => ORIGIN, bucket, sleep: async () => {} }) };
}

describe("보관함 연결: 사이트 보관함·소유 경로·다시 시도", () => {
  it("읽기·쓰기 허용 경로", () => {
    expect(canRead("publish-hub", `hub/${"a".repeat(32)}.jpg`)).toBe(true);
    expect(canRead("publish-hub", "other/a.jpg")).toBe(false);
    expect(canRead("post-images", `${OWNER}/x.png`)).toBe(true);
    expect(canRead("post-images", "../x.png")).toBe(false);
    expect(canRead("library", "a.png")).toBe(false);
    expect(canWrite("post-images", `hub-copy/${OWNER}/${"b".repeat(32)}.jpg`)).toBe(true);
    expect(canWrite("post-images", `${OWNER}/x.jpg`)).toBe(false); // 키트 원본 자리에는 안 씀
    expect(canWrite("library", `hub-copy/${OWNER}/${"b".repeat(32)}.jpg`)).toBe(false);
  });

  it("키트 사진은 우리 공개 주소만 보관함 경로로 바꿔 읽는다(다른 주소는 부르지 않음)", async () => {
    const f = fakeBuckets();
    f.files.set(`post-images/${OWNER}/a.jpg`, JPG);
    expect(await f.deps.download(`${ORIGIN}/storage/v1/object/public/post-images/${OWNER}/a.jpg`)).toEqual(JPG);
    expect(await f.deps.download(`https://evil.example/storage/v1/object/public/post-images/${OWNER}/a.jpg`)).toBeNull();
    expect(await f.deps.download(`${ORIGIN}/storage/v1/object/public/publish-hub/hub/${"a".repeat(32)}.jpg`)).toBeNull();
    expect(f.log).toEqual([`get post-images/${OWNER}/a.jpg`]);
  });

  it("일시 오류는 다시 시도(최대 3번), 없는 파일은 바로 null", async () => {
    const f = fakeBuckets({ failFirst: 2 });
    f.files.set(`post-images/${OWNER}/a.jpg`, JPG);
    expect((await f.deps.read("post-images", `${OWNER}/a.jpg`))?.bytes).toEqual(JPG);
    expect(f.log).toHaveLength(3);
    const g = fakeBuckets();
    expect(await g.deps.read("post-images", `${OWNER}/none.jpg`)).toBeNull();
    expect(g.log).toHaveLength(1);
    const h = fakeBuckets({ failFirst: 3 });
    h.files.set(`post-images/${OWNER}/a.jpg`, JPG);
    expect(await h.deps.read("post-images", `${OWNER}/a.jpg`)).toBeNull();
    expect(h.log).toHaveLength(3);
  });

  it("쓰기: 허용 경로·사진 형식만, 일시 오류는 다시 시도, 같은 이름이면 false(덮어쓰지 않음)", async () => {
    const f = fakeBuckets({ failFirst: 1 });
    const p = `hub-copy/${OWNER}/${"c".repeat(32)}.jpg`;
    expect(await f.deps.write("post-images", p, JPG, "image/jpeg")).toBe(true);
    expect(await f.deps.write("post-images", p, JPG, "image/jpeg")).toBe(false);
    expect(await f.deps.write("post-images", `${OWNER}/x.jpg`, JPG, "image/jpeg")).toBe(false);
    expect(await f.deps.write("post-images", `hub-copy/${OWNER}/${"d".repeat(32)}.jpg`, JPG, "text/html")).toBe(false);
    expect(f.log.filter((l) => l.startsWith("put"))).toHaveLength(3);
    expect(createHash("sha256").update(f.files.get(`post-images/${p}`)!).digest("hex")).toBe(createHash("sha256").update(JPG).digest("hex"));
  });

  it("공개 주소 앞부분은 https만", () => {
    const bad = buildCommonSourceStorage({ getClient: () => null, origin: () => "http://x.supabase.co", bucket: () => null });
    expect(bad.storageOrigin()).toBeNull();
    const good = buildCommonSourceStorage({ getClient: () => null, origin: () => `${ORIGIN}/`, bucket: () => null });
    expect(good.storageOrigin()).toBe(ORIGIN);
  });
});

describe("키트 글 만들기: 사진 고르기 null과 빈 배열", () => {
  it("null은 안 고름, []은 사진 없이 — 그대로 DB에 넘긴다", async () => {
    const seen: unknown[] = [];
    const client = { rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "publish_hub_get_source") return ok({ item: {}, content: { images: [] }, versions: [] });
      seen.push(args.p_image_choice);
      return args.p_image_choice === null ? dbFail("IMAGE_CHOICE_REQUIRED") : ok({ kit_post_id: "77", replayed: false });
    } };
    const f = fakeBuckets();
    const deps: api.SourceApiDeps = { getClient: () => client, storage: () => ({ ...f.deps, getClient: () => client }) };
    const base = { actorId: A, itemId: ITEM, version: 1, channel: "threads", requestKey: KEY };
    expect(await api.createKitPost(deps, { ...base, imageChoice: null })).toMatchObject({ ok: false, code: "IMAGE_CHOICE_REQUIRED" });
    expect(await api.createKitPost(deps, { ...base, imageChoice: [] })).toEqual({ ok: true, data: { kitPostId: "77", replayed: false } });
    expect(seen).toEqual([null, []]);
    expect(await api.createKitPost({ getClient: () => client, storage: () => null }, { ...base, imageChoice: [] })).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
  });
});

describe("R2 검수 보완: 목록 커서와 원문 저장 응답 검증", () => {
  it("목록: next_cursor null은 마지막 쪽으로 정상", async () => {
    const { deps } = fakeDb(() => ok({ sources: [], next_cursor: null }));
    expect(await api.listSources(deps, { actorId: A })).toEqual({ ok: true, data: { sources: [], next_cursor: null } });
  });

  it("목록: next_cursor가 있는데 id나 시각이 빠지거나 틀리면 FAILED", async () => {
    for (const bad of [{ id: ITEM }, { updated_at: "2026-12-10T00:00:00Z" }, { id: "x", updated_at: "2026-12-10T00:00:00Z" }, { id: ITEM, updated_at: "어제" }, "커서"]) {
      const { deps } = fakeDb(() => ok({ sources: [], next_cursor: bad }));
      expect(await api.listSources(deps, { actorId: A })).toMatchObject({ ok: false, code: "FAILED" });
    }
  });

  /** 키트 글 → 원문: 사진 없는 글(사진 목록 빈 배열)로 DB 응답만 바꿔 본다 */
  function captureDeps(saved: Record<string, unknown>) {
    const client = { rpc: async (fn: string) => (fn === "publish_hub_get_kit_post_images" ? ok({ image_urls: [] }) : { data: saved, error: null }) };
    const f = fakeBuckets();
    return { getClient: () => client, storage: () => ({ ...f.deps, getClient: () => client }) } as api.SourceApiDeps;
  }
  const cap = { actorId: A, channel: "threads", kitPostId: "123", requestKey: KEY };

  it("원문 저장: 정상 응답과 같은 요청 다시 부름(replayed true)", async () => {
    expect(await api.captureKitPost(captureDeps({ ok: true, item: { id: ITEM }, replayed: false }), cap)).toEqual({ ok: true, data: { item: { id: ITEM }, replayed: false } });
    expect(await api.captureKitPost(captureDeps({ ok: true, item: { id: ITEM }, replayed: true }), cap)).toEqual({ ok: true, data: { item: { id: ITEM }, replayed: true } });
  });

  it("원문 저장: 원문 번호나 다시 부름 여부가 빠지거나 틀리면 성공으로 보지 않음(FAILED)", async () => {
    for (const bad of [{ ok: true, item: {}, replayed: false }, { ok: true, item: { id: "x" }, replayed: false }, { ok: true, item: { id: ITEM } }, { ok: true, item: { id: ITEM }, replayed: "true" }, { ok: true, replayed: false }]) {
      expect(await api.captureKitPost(captureDeps(bad), cap)).toMatchObject({ ok: false, code: "FAILED" });
    }
    // 원문 저장(saveSource)도 같은 기준
    const { deps } = fakeDb(() => ok({ item: { title: "번호 없음" }, replayed: false }));
    const r = await api.saveSource(deps, { actorId: A, itemId: null, expectedVersion: null, requestKey: KEY, originChannel: "hub", originRef: null, title: "t", bodyHtml: "", summary: "", tags: [], images: [], coverIndex: null, linkUrl: null });
    expect(r).toMatchObject({ ok: false, code: "FAILED" });
  });

  it("사진 복사 모듈의 DB 오류는 이 층의 고정 오류 FAILED로", async () => {
    const client = { rpc: async () => ({ data: null, error: { code: "XX000" } }) };
    const f = fakeBuckets();
    const deps = { getClient: () => client, storage: () => ({ ...f.deps, getClient: () => client }) } as api.SourceApiDeps;
    expect(await api.captureKitPost(deps, cap)).toMatchObject({ ok: false, code: "FAILED" });
  });
});
