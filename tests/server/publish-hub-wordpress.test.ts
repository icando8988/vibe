/**
 * 발행 허브 H2 워드프레스 어댑터: 메모리 안 가짜 워드프레스 REST 서버로만 시험(바깥 요청 0).
 * 비밀번호는 가짜 값. 원문이 결과·오류 문장에 나오지 않는지도 본다.
 */
import { describe, expect, it, vi } from "vitest";
import { hubSlug, isPrivateAddress, lookupHubPost, normalizeSiteUrl, publishToWordpress, testConnection, type FetchLike, type WpConfig, type WpDeps } from "@/server/publish-hub/wordpress";
import type { WordpressPreview } from "@/server/publish-hub/transform";

const SITE = "https://blog.wonderfulodyssey.com";
const PW = "abcdEFGH1234ijklMNOP5678";
const CFG: WpConfig = { siteUrl: SITE, username: "owner", password: PW, postStatus: "draft", defaultCategoryId: 3 };
const TARGET = "a1b2c3d4-e5f6-4789-8abc-def012345678";
const PREVIEW: WordpressPreview = {
  title: "원더풀 1일차",
  content_html: "<p>본문</p>",
  excerpt: "소개",
  tags: ["여행", "달리기"],
  images: [{ path: "hub/a.jpg", alt: "출발" }, { path: "hub/b.jpg" }],
  featured_index: 0,
};

type Post = { id: number; slug: string; link: string; status: string; body: Record<string, unknown> };
type Opt = {
  me?: { status: number; body: unknown };
  postStatus?: number | "network" | "hang";
  mediaStatus?: number;
  tags?: { id: number; name: string }[];
  existing?: Post[];
  createTagConflict?: boolean;
};

function fakeWp(o: Opt = {}) {
  const posts: Post[] = [...(o.existing ?? [])];
  const tags = [...(o.tags ?? [])];
  const media: { id: number; slug: string; source_url: string }[] = [];
  const log: { method: string; url: string; auth: string | undefined; body: unknown }[] = [];
  let mediaId = 100;
  const json = (status: number, body: unknown) => ({ status, headers: { get: () => "application/json" }, text: async () => JSON.stringify(body) });
  const fetch = vi.fn<FetchLike>(async (url, init) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body ? `<${(init.body as Uint8Array).length} bytes>` : undefined;
    log.push({ method: init.method, url, auth: init.headers.Authorization, body });
    expect(init.redirect).toBe("manual");
    const u = new URL(url);
    if (u.origin !== SITE) throw new Error("다른 주소로 요청");
    const path = u.pathname.replace(/^\/wp-json/, "");
    if (init.headers.Authorization !== "Basic " + Buffer.from(`owner:${PW}`).toString("base64")) return json(401, { code: "incorrect_password" });
    if (path === "/wp/v2/users/me") return o.me ? json(o.me.status, o.me.body) : json(200, { name: "주인", roles: ["administrator"], capabilities: { publish_posts: true } });
    if (path === "/wp/v2/posts" && init.method === "GET") {
      const slug = u.searchParams.get("slug");
      return json(200, posts.filter((p) => p.slug === slug).map((p) => ({ id: p.id, link: p.link, slug: p.slug })));
    }
    if (path === "/wp/v2/posts" && init.method === "POST") {
      if (o.postStatus === "network") throw new Error(`socket closed ${PW}`);
      if (o.postStatus === "hang") return new Promise((_, rej) => init.signal?.addEventListener("abort", () => rej(new Error("aborted"))));
      const b = body as Record<string, unknown>;
      const p: Post = { id: 7 + posts.length, slug: String(b.slug), link: `${SITE}/?p=${7 + posts.length}`, status: String(b.status), body: b };
      posts.push(p); // 응답이 5xx여도 글은 만들어진 경우(모름)
      if (o.postStatus && o.postStatus !== 201) return json(o.postStatus, { code: "rest_error", message: `fail ${PW}` });
      return json(201, { id: p.id, link: p.link, slug: p.slug, status: p.status });
    }
    if (path === "/wp/v2/tags" && init.method === "GET") {
      const q = u.searchParams.get("search") ?? "";
      return json(200, tags.filter((t) => t.name.includes(q)));
    }
    if (path === "/wp/v2/tags" && init.method === "POST") {
      const name = (body as { name: string }).name;
      if (o.createTagConflict) return json(400, { code: "term_exists", data: { term_id: 55 } });
      const t = { id: 40 + tags.length, name };
      tags.push(t);
      return json(201, t);
    }
    if (path === "/wp/v2/media" && init.method === "GET") {
      const slug = u.searchParams.get("slug");
      return json(200, media.filter((m) => m.slug === slug));
    }
    if (path === "/wp/v2/media" && init.method === "POST") {
      if (o.mediaStatus && o.mediaStatus !== 201) return json(o.mediaStatus, { code: "rest_upload_error" });
      mediaId++;
      // 워드프레스처럼 파일 이름(확장자 뺀 것)이 미디어 슬러그
      const fn = /filename="([^"]+)"/.exec(init.headers["Content-Disposition"] ?? "")?.[1] ?? "x.jpg";
      const m = { id: mediaId, slug: fn.replace(/\.[a-z]+$/, ""), source_url: `${SITE}/wp-content/uploads/${mediaId}.jpg` };
      media.push(m);
      return json(201, m);
    }
    if (/^\/wp\/v2\/media\/\d+$/.test(path)) return json(200, {});
    return json(404, { code: "rest_no_route" });
  });
  const deps: WpDeps = {
    fetch,
    loadImage: async (path) => (path.startsWith("hub/") ? { bytes: new Uint8Array([1, 2, 3]), contentType: "image/jpeg", filename: path.split("/").pop()! } : null),
    timeoutMs: 200,
  };
  return { deps, posts, tags, log, fetch, media };
}

describe("주소", () => {
  it("https 도메인만, IP·localhost·포트·쿼리 거절, 끝 / 없앰", () => {
    expect(normalizeSiteUrl("https://Blog.WonderfulOdyssey.com/")).toBe(SITE);
    expect(normalizeSiteUrl("https://wonderfulodyssey.com/blog")).toBe("https://wonderfulodyssey.com/blog");
    for (const bad of ["http://blog.x.com", "https://127.0.0.1", "https://localhost", "https://a.local", "https://x.com:8443", "https://u:p@x.com", "https://x.com/?a=1", "https://x", "ftp://x.com", 1]) {
      expect(normalizeSiteUrl(bad), String(bad)).toBeNull();
    }
  });
  it("고정 슬러그", () => {
    expect(hubSlug(TARGET)).toBe("wo-a1b2c3d4e5f6");
  });
});

describe("연결 시험", () => {
  it("성공·권한 판정", async () => {
    expect(await testConnection(fakeWp().deps, CFG)).toEqual({ ok: true, name: "주인", canPublish: true });
    expect(await testConnection(fakeWp({ me: { status: 200, body: { name: "기고", roles: ["contributor"], capabilities: { edit_posts: true } } } }).deps, CFG)).toEqual({ ok: true, name: "기고", canPublish: false });
    expect(await testConnection(fakeWp({ me: { status: 200, body: { name: "구독", roles: ["subscriber"], capabilities: {} } } }).deps, CFG)).toMatchObject({ ok: false, reason: "forbidden" });
  });
  it("실패 이유를 쉬운 말로: 머리글 막힘(카페24)·비밀번호 틀림·REST 꺼짐·넘어감·안 닿음·설정 없음", async () => {
    expect(await testConnection(fakeWp({ me: { status: 401, body: { code: "rest_not_logged_in" } } }).deps, CFG)).toMatchObject({ ok: false, reason: "auth_header_blocked" });
    expect(await testConnection(fakeWp().deps, { ...CFG, password: "zzzzEFGH1234ijklMNOP5678" })).toMatchObject({ ok: false, reason: "bad_credentials" });
    expect(await testConnection(fakeWp({ me: { status: 404, body: { code: "rest_no_route" } } }).deps, CFG)).toMatchObject({ ok: false, reason: "rest_off" });
    expect(await testConnection(fakeWp({ me: { status: 301, body: null } }).deps, CFG)).toMatchObject({ ok: false, reason: "redirected" });
    const down: WpDeps = { fetch: async () => { throw new Error("ENOTFOUND"); }, loadImage: async () => null };
    expect(await testConnection(down, CFG)).toMatchObject({ ok: false, reason: "unreachable" });
    const none = fakeWp();
    expect(await testConnection(none.deps, { ...CFG, siteUrl: "http://x.com" })).toMatchObject({ ok: false, reason: "invalid_settings" });
    expect(none.fetch).not.toHaveBeenCalled();
    const blocked = await testConnection(fakeWp({ me: { status: 401, body: { code: "rest_not_logged_in" } } }).deps, CFG);
    if (!blocked.ok) expect(blocked.message).toContain(".htaccess");
  });
});

describe("게시", () => {
  it("사진 → 태그(있으면 재사용) → 마지막 요청 표시 → 글 1회, 임시 글·슬러그·대표 사진·분류", async () => {
    const wp = fakeWp({ tags: [{ id: 9, name: "여행" }] });
    const order: string[] = [];
    const markFinal = vi.fn(async () => {
      order.push("final");
      return true;
    });
    const r = await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: PREVIEW, markFinal });
    expect(r).toEqual({ status: "published", externalId: "7", externalUrl: `${SITE}/?p=7`, reused: false });
    expect(markFinal).toHaveBeenCalledTimes(1);
    const posts = wp.log.filter((l) => l.method === "POST" && l.url.endsWith("/wp/v2/posts"));
    expect(posts).toHaveLength(1);
    const body = posts[0]!.body as Record<string, unknown>;
    expect(body).toMatchObject({ title: "원더풀 1일차", status: "draft", slug: "wo-a1b2c3d4e5f6", tags: [9, 41], featured_media: 101, categories: [3], excerpt: "소개" });
    expect(String(body.content)).toBe(`<p>본문</p><figure><img src="${SITE}/wp-content/uploads/102.jpg" alt=""></figure>`);
    // 마지막 요청은 표시 뒤에만
    const idxFinalCall = wp.log.findIndex((l) => l.method === "POST" && l.url.endsWith("/wp/v2/posts"));
    expect(wp.log.slice(0, idxFinalCall).every((l) => !l.url.endsWith("/wp/v2/posts") || l.method === "GET")).toBe(true);
    expect(order).toEqual(["final"]);
    expect(wp.log.every((l) => l.url.startsWith(`${SITE}/wp-json/`))).toBe(true);
  });

  it("같은 슬러그 글이 이미 있으면(모름 뒤 다시 보내기) 다시 만들지 않고 그 글, 표시는 1회(DB 규칙)", async () => {
    const wp = fakeWp({ existing: [{ id: 3, slug: "wo-a1b2c3d4e5f6", link: `${SITE}/?p=3`, status: "draft", body: {} }] });
    const markFinal = vi.fn(async () => true);
    expect(await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: PREVIEW, markFinal })).toEqual({ status: "published", externalId: "3", externalUrl: `${SITE}/?p=3`, reused: true });
    expect(markFinal).toHaveBeenCalledTimes(1);
    expect(wp.log.filter((l) => l.method === "POST")).toHaveLength(0);
    const lost = fakeWp({ existing: [{ id: 3, slug: "wo-a1b2c3d4e5f6", link: `${SITE}/?p=3`, status: "draft", body: {} }] });
    expect(await publishToWordpress(lost.deps, { cfg: CFG, targetId: TARGET, preview: PREVIEW, markFinal: async () => false })).toMatchObject({ status: "failed", errorCode: "LEASE_LOST" });
  });

  it("표시가 거절되면(임대 끝) 글을 보내지 않음", async () => {
    const wp = fakeWp();
    const r = await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: PREVIEW, markFinal: async () => false });
    expect(r).toMatchObject({ status: "failed", errorCode: "LEASE_LOST", finalSent: false });
    expect(wp.posts).toHaveLength(0);
  });

  it("사진·태그 실패는 보내기 전 실패(표시 안 함), 사진 형식도 확인", async () => {
    const m = vi.fn(async () => true);
    expect(await publishToWordpress(fakeWp({ mediaStatus: 500 }).deps, { cfg: CFG, targetId: TARGET, preview: PREVIEW, markFinal: m })).toMatchObject({ status: "failed", errorCode: "WP_MEDIA_FAILED", finalSent: false });
    const wp = fakeWp();
    expect(await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: { ...PREVIEW, images: [{ path: "other/x.jpg" }], featured_index: null }, markFinal: m })).toMatchObject({ errorCode: "WP_MEDIA_FAILED" });
    expect(m).not.toHaveBeenCalled();
    const conflict = fakeWp({ createTagConflict: true });
    const ok = await publishToWordpress(conflict.deps, { cfg: CFG, targetId: TARGET, preview: { ...PREVIEW, images: [], featured_index: null, tags: ["새태그"] }, markFinal: m });
    expect(ok.status).toBe("published");
    expect((conflict.log.find((l) => l.method === "POST" && l.url.endsWith("/wp/v2/posts"))!.body as Record<string, unknown>).tags).toEqual([55]);
  });

  it("마지막 요청 뒤: 5xx·끊김·시간 초과 = 모름, 4xx = 실패(보냄 표시), 비밀번호는 어디에도 없음", async () => {
    const cases: [Opt["postStatus"], string, string][] = [
      [500, "unknown", "WP_HTTP_500"],
      ["network", "unknown", "WP_NETWORK"],
      ["hang", "unknown", "WP_TIMEOUT"],
      [400, "failed", "WP_REJECTED_400"],
      [403, "failed", "WP_REJECTED_403"],
    ];
    for (const [st, status, code] of cases) {
      const wp = fakeWp({ postStatus: st });
      const markFinal = vi.fn(async () => true);
      const r = await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: { ...PREVIEW, images: [], featured_index: null }, markFinal });
      expect(r, String(st)).toMatchObject({ status, errorCode: code });
      if (r.status === "failed") expect(r.finalSent).toBe(true);
      expect(markFinal).toHaveBeenCalledTimes(1);
      expect(wp.log.filter((l) => l.method === "POST" && l.url.endsWith("/wp/v2/posts"))).toHaveLength(1);
      expect(JSON.stringify(r)).not.toContain(PW);
    }
  });

  it("모름 뒤 확인 단추: 슬러그로 찾으면 그 글, 없으면 null", async () => {
    const wp = fakeWp({ postStatus: 502 });
    await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: { ...PREVIEW, images: [], featured_index: null }, markFinal: async () => true });
    expect(await lookupHubPost(wp.deps, { cfg: CFG, targetId: TARGET })).toEqual({ id: "7", link: `${SITE}/?p=7` });
    expect(await lookupHubPost(fakeWp().deps, { cfg: CFG, targetId: TARGET })).toBeNull();
    expect(await lookupHubPost(fakeWp().deps, { cfg: { ...CFG, siteUrl: "http://x.com" }, targetId: TARGET })).toBe("error");
  });
});

describe("H2H3 보완", () => {
  it("다: 다시 실행 때 같은 이름 사진을 찾아 다시 씀(사진이 또 올라가지 않음)", async () => {
    const wp = fakeWp();
    // 1회차: 사진은 올렸지만 표시가 거절돼 글은 안 보냄
    expect(await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: PREVIEW, markFinal: async () => false })).toMatchObject({ errorCode: "LEASE_LOST" });
    expect(wp.media.map((m) => m.slug)).toEqual(["wo-a1b2c3d4e5f6-1", "wo-a1b2c3d4e5f6-2"]);
    // 2회차: 사진 올리기 0, 같은 사진 번호로 글
    const before = wp.log.filter((l) => l.method === "POST" && l.url.endsWith("/wp/v2/media")).length;
    const r = await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: PREVIEW, markFinal: async () => true });
    expect(r.status).toBe("published");
    expect(wp.log.filter((l) => l.method === "POST" && l.url.endsWith("/wp/v2/media")).length).toBe(before);
    expect(wp.media).toHaveLength(2);
    expect((wp.log.find((l) => l.method === "POST" && l.url.endsWith("/wp/v2/posts"))!.body as Record<string, unknown>).featured_media).toBe(101);
  });
  it("다: 사진 찾기가 실패하면 올리지 않고 보내기 전 실패", async () => {
    const wp = fakeWp();
    wp.deps.fetch = vi.fn<FetchLike>(async (url, init) => (url.includes("/wp/v2/media?") ? { status: 500, headers: { get: () => "application/json" }, text: async () => "{}" } : wp.fetch(url, init)));
    const m = vi.fn(async () => true);
    expect(await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: PREVIEW, markFinal: m })).toMatchObject({ errorCode: "WP_MEDIA_FAILED", finalSent: false });
    expect(m).not.toHaveBeenCalled();
    expect(wp.media).toHaveLength(0);
  });
  it("가: 마지막 요청(제한+10초)이 실행 한도 안에 못 끝나면 표시 없이 NO_TIME", async () => {
    const wp = fakeWp();
    wp.deps.now = () => 1_000_000;
    const m = vi.fn(async () => true);
    const r = await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: PREVIEW, markFinal: m, deadlineAt: 1_000_000 + 10_100 });
    expect(r).toMatchObject({ status: "failed", errorCode: "NO_TIME", finalSent: false });
    expect(m).not.toHaveBeenCalled();
    expect(wp.posts).toHaveLength(0);
    expect(await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: PREVIEW, markFinal: m, deadlineAt: 1_000_000 + 10_200 })).toMatchObject({ status: "published" });
  });
  it("관찰: 사설·루프백·링크로컬로 풀리는 주소는 연결 시험·보내기 모두 거절(요청 0)", async () => {
    for (const ips of [["10.0.0.5"], ["93.184.216.34", "127.0.0.1"], ["169.254.169.254"], ["::1"], ["fd00::1"], ["::ffff:192.168.0.1"]]) {
      const wp = fakeWp();
      wp.deps.resolveHost = async () => ips;
      expect(await testConnection(wp.deps, CFG), ips.join()).toMatchObject({ ok: false, reason: "private_address" });
      const m = vi.fn(async () => true);
      expect(await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: PREVIEW, markFinal: m })).toMatchObject({ status: "failed", errorCode: "WP_PRIVATE_ADDRESS" });
      expect(wp.fetch).not.toHaveBeenCalled();
      expect(m).not.toHaveBeenCalled();
    }
    const gone = fakeWp();
    gone.deps.resolveHost = async () => { throw new Error("ENOTFOUND"); };
    expect(await testConnection(gone.deps, CFG)).toMatchObject({ ok: false, reason: "unreachable" });
  });
  it("관찰: 보내기 직전에 주소가 내부로 바뀌면(두 번째 확인) 표시 없이 거절", async () => {
    const wp = fakeWp();
    let n = 0;
    wp.deps.resolveHost = async () => (++n === 1 ? ["93.184.216.34"] : ["10.1.2.3"]);
    const m = vi.fn(async () => true);
    expect(await publishToWordpress(wp.deps, { cfg: CFG, targetId: TARGET, preview: PREVIEW, markFinal: m })).toMatchObject({ errorCode: "WP_PRIVATE_ADDRESS" });
    expect(m).not.toHaveBeenCalled();
    expect(wp.posts).toHaveLength(0);
  });
  it("isPrivateAddress 표", () => {
    for (const ip of ["0.0.0.0", "10.1.1.1", "100.64.0.1", "127.0.0.1", "169.254.1.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "224.0.0.1", "::", "::1", "fc00::1", "fe80::1", "ff02::1", "::ffff:10.0.0.1", "bad", "1.2.3"]) expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });
});
