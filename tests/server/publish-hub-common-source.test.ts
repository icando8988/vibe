/**
 * 공통 원문 사진 복사(서버, 순수). 가짜 자료만.
 * 일부 복사 뒤 실패 → 같은 요청으로 이어서 복구, DB 저장 실패 뒤 재시도, 재시도 사이 사진이 바뀌면 덮지 않고 IMAGE_CHANGED(DB 호출 0),
 * 다른 곳 주소·형식 밖·너무 큼 거절, 키트 글로 만들 때 고른 사진만 고른 순서대로.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  COMMON_SOURCE_RPC,
  captureKitPostToSource,
  createKitPostFromSource,
  hubCopyPath,
  kitCopyPath,
  kitObjectFromUrl,
  sniffImageType,
  type CommonSourceDeps,
} from "@/server/publish-hub/common-source";

const ADMIN = "00000000-0000-4000-8000-00000000c5b1";
const KEY = "00000000-0000-4000-9000-000000000001";
const ITEM = "00000000-0000-4000-a000-000000000001";
const ORIGIN = "https://abcdefgh.supabase.co";
const URL_ = (b: string, p: string) => `${ORIGIN}/storage/v1/object/public/${b}/${p}`;
const JPG = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n, n, n]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
type Call = { fn: string; args: Record<string, unknown> };

function fake(opts: { kitUrls?: string[]; remote?: Map<string, Uint8Array>; captureResult?: () => unknown; writeFailAt?: Set<string>; sourceImages?: { path: string }[]; sourceHtml?: string } = {}) {
  const store = new Map<string, Uint8Array>(); // "bucket/path"
  const remote = opts.remote ?? new Map<string, Uint8Array>();
  const calls: Call[] = [];
  const writes: string[] = [];
  const deps: CommonSourceDeps = {
    getClient: () => ({
      rpc: async (fn, args) => {
        calls.push({ fn, args });
        if (fn === COMMON_SOURCE_RPC.kitImages) return { data: { ok: true, image_urls: opts.kitUrls ?? [] }, error: null };
        if (fn === COMMON_SOURCE_RPC.capture) return { data: opts.captureResult ? opts.captureResult() : { ok: true, replayed: false, item: { id: ITEM } }, error: null };
        if (fn === COMMON_SOURCE_RPC.getSource) return { data: { ok: true, content: { images: opts.sourceImages ?? [], body_html: opts.sourceHtml } }, error: null };
        if (fn === COMMON_SOURCE_RPC.registerCopy) return { data: { ok: true }, error: null };
        if (fn === COMMON_SOURCE_RPC.createKitPost) return { data: { ok: true, replayed: false, kit_post_id: "p1" }, error: null };
        return { data: null, error: { code: "x" } };
      },
    }),
    storageOrigin: () => ORIGIN,
    download: async (url) => remote.get(url) ?? null,
    read: async (bucket, path) => {
      const b = store.get(`${bucket}/${path}`);
      return b ? { bytes: b } : null;
    },
    write: async (bucket, path, bytes) => {
      const k = `${bucket}/${path}`;
      if (opts.writeFailAt?.has(k)) return false;
      if (store.has(k)) return false;
      store.set(k, bytes);
      writes.push(k);
      return true;
    },
  };
  return { deps, store, remote, calls, writes };
}
const cap = (deps: CommonSourceDeps, key = KEY) => captureKitPostToSource(deps, { actorId: ADMIN, channel: "instagram", kitPostId: "11111111-1111-4111-8111-111111111111", requestKey: key });

it("워드프레스 초안은 편집기에 저장할 HTML에서 실행 가능한 태그와 속성을 제거한다", async () => {
  const f = fake({ sourceHtml: '<p onclick="alert(1)">본문<strong> 강조</strong></p><script>alert(2)</script>' });
  expect(await createKitPostFromSource(f.deps, {
    actorId: ADMIN, itemId: ITEM, version: 1, channel: "wordpress", requestKey: KEY, imageChoice: [],
  })).toMatchObject({ ok: true });
  expect(f.calls.find(call => call.fn === COMMON_SOURCE_RPC.createKitPost)?.args.p_wordpress_html).toBe("<p>본문<strong> 강조</strong></p>");
});

describe("키트 글 → 원문", () => {
  const u = [URL_("insta-post-images", "c/0.jpg"), URL_("insta-post-images", "c/1.png"), URL_("insta-post-images", "c/2.jpg")];
  const remote = () => new Map<string, Uint8Array>([[u[0]!, JPG(1)], [u[1]!, PNG], [u[2]!, JPG(3)]]);

  it("목록 순서대로 정해진 이름에 복사하고 DB에 원본 주소·이름·sha256·크기를 한 번에 넘긴다", async () => {
    const f = fake({ kitUrls: u, remote: remote() });
    const r = await cap(f.deps);
    expect(r).toMatchObject({ ok: true, replayed: false });
    const capCalls = f.calls.filter((c) => c.fn === COMMON_SOURCE_RPC.capture);
    expect(capCalls).toHaveLength(1);
    expect(capCalls[0]!.args.p_source_images).toEqual([
      { source_url: u[0], path: hubCopyPath(KEY, 1, "jpg"), sha256: sha(JPG(1)), size: 7 },
      { source_url: u[1], path: hubCopyPath(KEY, 2, "png"), sha256: sha(PNG), size: 9 },
      { source_url: u[2], path: hubCopyPath(KEY, 3, "jpg"), sha256: sha(JPG(3)), size: 7 },
    ]);
    expect(f.writes).toEqual([1, 2, 3].map((n) => `publish-hub/${hubCopyPath(KEY, n, n === 2 ? "png" : "jpg")}`));
  });
  it("둘째 장 복사가 실패하면 DB 호출 0, 같은 요청으로 다시 하면 첫 장은 건너뛰고 이어서 복구", async () => {
    const bad = `publish-hub/${hubCopyPath(KEY, 2, "png")}`;
    const f = fake({ kitUrls: u, remote: remote(), writeFailAt: new Set([bad]) });
    expect(await cap(f.deps)).toMatchObject({ ok: false, code: "IMAGE_IMPORT_FAILED" });
    expect(f.calls.some((c) => c.fn === COMMON_SOURCE_RPC.capture)).toBe(false);
    expect(f.writes).toHaveLength(1);
    // 보관함이 돌아옴(같은 store를 쓰는 새 의존성)
    const g = fake({ kitUrls: u, remote: remote() });
    for (const [k, v] of f.store) g.store.set(k, v);
    const r = await cap(g.deps);
    expect(r.ok).toBe(true);
    expect(g.writes).toEqual([bad, `publish-hub/${hubCopyPath(KEY, 3, "jpg")}`]);
  });
  it("복사는 다 됐는데 DB 저장이 실패하면, 같은 요청으로 다시 해 복사 0번·DB 한 번 더로 끝난다", async () => {
    let n = 0;
    const f = fake({ kitUrls: u, remote: remote(), captureResult: () => (n++ === 0 ? { ok: false, code: "IMAGE_IMPORT_FAILED", message: "x" } : { ok: true, replayed: false, item: { id: ITEM } }) });
    expect(await cap(f.deps)).toMatchObject({ ok: false, code: "IMAGE_IMPORT_FAILED" });
    const before = f.writes.length;
    expect((await cap(f.deps)).ok).toBe(true);
    expect(f.writes.length).toBe(before);
    expect(f.calls.filter((c) => c.fn === COMMON_SOURCE_RPC.capture)).toHaveLength(2);
  });
  it("재시도 사이 키트 사진 바이트가 바뀌면 덮지 않고 IMAGE_CHANGED, DB 호출 0", async () => {
    const f = fake({ kitUrls: u, remote: remote(), writeFailAt: new Set([`publish-hub/${hubCopyPath(KEY, 2, "png")}`]) });
    await cap(f.deps);
    const changed = remote();
    changed.set(u[0]!, JPG(9));
    const g = fake({ kitUrls: u, remote: changed });
    for (const [k, v] of f.store) g.store.set(k, v);
    expect(await cap(g.deps)).toMatchObject({ ok: false, code: "IMAGE_CHANGED" });
    expect(g.calls.some((c) => c.fn === COMMON_SOURCE_RPC.capture)).toBe(false);
    expect(g.store.get(`publish-hub/${hubCopyPath(KEY, 1, "jpg")}`)).toEqual(JPG(1));
  });
  it("다른 곳 주소·다른 버킷은 내려받지 않음, 형식 밖·빈 파일·10MB 넘음·내려받기 실패는 고정 오류", async () => {
    for (const bad of ["https://evil.example/storage/v1/object/public/insta-post-images/a.jpg", URL_("publish-hub", "hub/a.jpg"), URL_("insta-post-images", "../x.jpg")]) {
      const f = fake({ kitUrls: [bad], remote: new Map([[bad, JPG(1)]]) });
      expect((await cap(f.deps)), bad).toMatchObject({ ok: false, code: "IMAGE_SOURCE_UNSUPPORTED" });
      expect(f.writes).toEqual([]);
    }
    const one = u[0]!;
    expect(await cap(fake({ kitUrls: [one], remote: new Map([[one, new Uint8Array([1, 2, 3, 4])]]) }).deps)).toMatchObject({ code: "IMAGE_SOURCE_UNSUPPORTED" });
    expect(await cap(fake({ kitUrls: [one], remote: new Map([[one, new Uint8Array(0)]]) }).deps)).toMatchObject({ code: "IMAGE_SOURCE_UNSUPPORTED" });
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    big.set([0xff, 0xd8, 0xff]);
    expect(await cap(fake({ kitUrls: [one], remote: new Map([[one, big]]) }).deps)).toMatchObject({ code: "IMAGE_SOURCE_UNSUPPORTED" });
    expect(await cap(fake({ kitUrls: [one] }).deps)).toMatchObject({ code: "IMAGE_IMPORT_FAILED" });
  });
  it("입력 검사: 채널·글 번호·요청 키, 저장소 없음", async () => {
    const f = fake();
    expect(await captureKitPostToSource(f.deps, { actorId: ADMIN, channel: "tistory", kitPostId: "1", requestKey: KEY })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await captureKitPostToSource(f.deps, { actorId: ADMIN, channel: "threads", kitPostId: "../x", requestKey: KEY })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await captureKitPostToSource(f.deps, { actorId: ADMIN, channel: "threads", kitPostId: "1", requestKey: "k" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await captureKitPostToSource({ ...f.deps, getClient: () => null }, { actorId: ADMIN, channel: "threads", kitPostId: "1", requestKey: KEY })).toMatchObject({ code: "NOT_CONFIGURED" });
    expect(f.calls).toEqual([]);
  });
});

describe("원문 → 키트 글", () => {
  const P = (n: number) => `hub/${n.toString(16).padStart(32, "0")}.jpg`;
  const mk = (choice: unknown) => ({ actorId: ADMIN, itemId: ITEM, version: 2, channel: "naver_blog", requestKey: KEY, imageChoice: choice });
  it("고른 번호만 고른 순서대로 키트 보관함에 복사하고 그 주소를 DB에 넘긴다", async () => {
    const f = fake({ sourceImages: [{ path: P(1) }, { path: P(2) }, { path: P(3) }] });
    for (const n of [1, 2, 3]) f.store.set(`publish-hub/${P(n)}`, JPG(n));
    expect(await createKitPostFromSource(f.deps, mk([2, 0]))).toMatchObject({ code: "INVALID_INPUT" });
    const r = await createKitPostFromSource(f.deps, mk([0, 2]));
    expect(r).toEqual({ ok: true, kitPostId: "p1", replayed: false });
    const call = f.calls.find((c) => c.fn === COMMON_SOURCE_RPC.createKitPost)!;
    expect(call.args.p_image_choice).toEqual([0, 2]);
    expect(call.args.p_image_urls).toEqual([URL_("blog-post-images", kitCopyPath(ADMIN, KEY, 1, "jpg")), URL_("blog-post-images", kitCopyPath(ADMIN, KEY, 2, "jpg"))]);
    expect(f.store.get(`blog-post-images/${kitCopyPath(ADMIN, KEY, 1, "jpg")}`)).toEqual(JPG(1));
    expect(f.store.get(`blog-post-images/${kitCopyPath(ADMIN, KEY, 2, "jpg")}`)).toEqual(JPG(3));
  });
  it("고르지 않음(null)·빈 배열은 복사 없이 DB에 그대로(고르기 필수 판단은 DB)", async () => {
    for (const choice of [null, []]) {
      const f = fake({ sourceImages: [{ path: P(1) }] });
      await createKitPostFromSource(f.deps, mk(choice));
      expect(f.writes).toEqual([]);
      expect(f.calls.map((c) => c.fn)).toEqual([COMMON_SOURCE_RPC.createKitPost]);
      expect(f.calls[0]!.args.p_image_choice).toEqual(choice);
    }
  });
  it("원문 사진이 보관함에 없으면 IMAGE_IMPORT_FAILED, 키트 쪽 같은 이름이 다른 바이트면 IMAGE_CHANGED, 둘 다 DB 저장 호출 0", async () => {
    const f = fake({ sourceImages: [{ path: P(1) }] });
    expect(await createKitPostFromSource(f.deps, mk([0]))).toMatchObject({ code: "IMAGE_IMPORT_FAILED" });
    f.store.set(`publish-hub/${P(1)}`, JPG(1));
    f.store.set(`blog-post-images/${kitCopyPath(ADMIN, KEY, 1, "jpg")}`, JPG(7));
    expect(await createKitPostFromSource(f.deps, mk([0]))).toMatchObject({ code: "IMAGE_CHANGED" });
    expect(f.calls.some((c) => c.fn === COMMON_SOURCE_RPC.createKitPost)).toBe(false);
  });
  it("입력 검사: 번호 형식·버전·요청 키", async () => {
    const f = fake();
    for (const bad of [[-1], [1.5], ["0"], "0", Array(11).fill(0)]) expect(await createKitPostFromSource(f.deps, mk(bad)), JSON.stringify(bad)).toMatchObject({ code: "INVALID_INPUT" });
    expect(await createKitPostFromSource(f.deps, { ...mk([]), version: 0 })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await createKitPostFromSource(f.deps, { ...mk([]), requestKey: "x" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(f.calls).toEqual([]);
  });
});

describe("도우미", () => {
  it("형식은 앞 바이트로, 주소는 우리 Supabase 키트 버킷만", () => {
    expect(sniffImageType(JPG(0))).toBe("image/jpeg");
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBe("image/gif");
    expect(sniffImageType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe("image/webp");
    expect(sniffImageType(new Uint8Array([0x3c, 0x73, 0x76, 0x67]))).toBeNull();
    expect(kitObjectFromUrl(ORIGIN, URL_("post-images", "a/b.jpg"))).toEqual({ bucket: "post-images", path: "a/b.jpg" });
    expect(kitObjectFromUrl(ORIGIN + "/", URL_("blog-post-images", "x.jpg"))).toEqual({ bucket: "blog-post-images", path: "x.jpg" });
    expect(kitObjectFromUrl(ORIGIN, URL_("library", "x.jpg"))).toBeNull();
    expect(kitObjectFromUrl(ORIGIN, `${ORIGIN}/storage/v1/object/sign/post-images/x.jpg`)).toBeNull();
    expect(hubCopyPath(KEY, 1, "jpg")).toMatch(/^hub\/[0-9a-f]{32}\.jpg$/);
  });
});
