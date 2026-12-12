/**
 * 워드프레스 키트 구글 블로그 발행(2026-12-12 되살림) — 게시 스위치·처음 보낸 블로그·결과 기록.
 * 실제 구글 요청 없음(가짜 fetch). 토큰은 가짜 값.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const fakes = vi.hoisted(() => ({ getValidBloggerToken: vi.fn() }));
vi.mock("@/server/publish-hub/service", () => ({ getSettings: vi.fn(), publishHubDeps: {} }));
vi.mock("@/server/publish-hub/core", () => ({ readWordpressPassword: vi.fn() }));
vi.mock("@/kits/wp/lib/googleConnect", () => ({ getValidBloggerToken: fakes.getValidBloggerToken }));

import { publishPost, cancelScheduled } from "@/kits/wp/lib/publishFlow";

const actor = "00000000-0000-4000-8000-000000000001";
type Post = Record<string, unknown>;

function fakeAdmin(post: Post) {
  const updates: Record<string, unknown>[] = [];
  let mode: "read" | "update" = "read";
  const chain: Record<string, unknown> = {
    select: () => (mode === "update" ? Promise.resolve({ data: [{ id: post.id }] }) : chain),
    eq: () => chain, in: () => chain, is: () => chain,
    maybeSingle: async () => ({ data: post }),
    update: (p: Record<string, unknown>) => { mode = "update"; updates.push(p); return chain; },
    then: (res: (v: unknown) => unknown) => { mode = "read"; return Promise.resolve({ error: null }).then(res); },
  };
  return { admin: { from: () => { mode = "read"; return chain; }, storage: { from: () => ({}) } }, updates };
}
const draft = (extra: Post = {}): Post => ({ id: "post-1", platform: "blogger", status: "ready", title: "제목", html: "<p>본문</p>", excerpt: null, slug: null, tags: ["여행"], images: [], remote_id: null, blog_ref: null, expires_at: null, ...extra });
const account = (blogId: string | null) => ({ settings: blogId ? { blog_id: blogId } : {} });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => vi.resetAllMocks());

describe("구글 블로그 발행", () => {
  it("스위치가 꺼져 있으면 토큰도 읽지 않고, 글을 잠그거나 구글에 보내지 않는다", async () => {
    const { admin, updates } = fakeAdmin(draft());
    const fetchImpl = vi.fn();
    const publishOpen = vi.fn(async () => false);
    await expect(publishPost(admin, actor, "post-1", { mode: "publish" }, { publishOpen, blogger: { fetchImpl } })).rejects.toMatchObject({ code: "switch_off" });
    expect(publishOpen).toHaveBeenCalledWith("blogger");
    expect(fakes.getValidBloggerToken).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("바로 발행: 고른 블로그에 한 번 보내고 글 주소·blog_ref를 기록한다", async () => {
    fakes.getValidBloggerToken.mockResolvedValue({ token: "fake-token", account: account("777") });
    const { admin, updates } = fakeAdmin(draft());
    const fetchImpl = vi.fn(async () => json({ id: "p1", url: "https://me.blogspot.com/p1", status: "LIVE" }));
    const r = await publishPost(admin, actor, "post-1", { mode: "publish" }, { publishOpen: async () => true, blogger: { fetchImpl }, now: () => Date.parse("2026-12-12T00:00:00Z") });
    expect(r).toMatchObject({ status: "published", remoteId: "p1", url: "https://me.blogspot.com/p1", platform: "blogger" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/blogs/777/posts?isDraft=false");
    expect(init.method).toBe("POST");
    expect(updates.at(-1)).toMatchObject({ status: "published", remote_id: "p1", blog_ref: "777", keep_images: true });
  });

  it("블로그를 고르지 않았으면 보내지 않고 원래 상태로 되돌린다", async () => {
    fakes.getValidBloggerToken.mockResolvedValue({ token: "fake-token", account: account(null) });
    const { admin, updates } = fakeAdmin(draft());
    const fetchImpl = vi.fn();
    await expect(publishPost(admin, actor, "post-1", { mode: "publish" }, { publishOpen: async () => true, blogger: { fetchImpl } })).rejects.toMatchObject({ code: "bad_request" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(updates.at(-1)).toMatchObject({ status: "ready", error_code: "bad_request" });
  });

  it("보낸 뒤 구글이 500이면 「확인 필요」로 남기고 다시 보내지 않는다", async () => {
    fakes.getValidBloggerToken.mockResolvedValue({ token: "fake-token", account: account("777") });
    const { admin, updates } = fakeAdmin(draft());
    const fetchImpl = vi.fn(async () => json({ error: { message: "backend" } }, 500));
    await expect(publishPost(admin, actor, "post-1", { mode: "publish" }, { publishOpen: async () => true, blogger: { fetchImpl } })).rejects.toMatchObject({ code: "uncertain" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(updates.at(-1)).toMatchObject({ status: "uncertain" });
  });

  it("초안을 발행으로 바꿀 때·예약 취소할 때, 처음 보낸 블로그가 아니면 구글에 보내지 않는다", async () => {
    fakes.getValidBloggerToken.mockResolvedValue({ token: "fake-token", account: account("888") });
    const fetchImpl = vi.fn();
    const sent = fakeAdmin(draft({ status: "draft", remote_id: "p1", blog_ref: "777" }));
    await expect(publishPost(sent.admin, actor, "post-1", { mode: "publish" }, { publishOpen: async () => true, blogger: { fetchImpl } })).rejects.toMatchObject({ code: "bad_request" });
    expect(sent.updates.at(-1)).toMatchObject({ status: "draft", error_code: "bad_request" });
    const sched = fakeAdmin(draft({ status: "scheduled", remote_id: "p1", blog_ref: "777" }));
    await expect(cancelScheduled(sched.admin, actor, "post-1", { blogger: { fetchImpl } })).rejects.toMatchObject({ code: "bad_request" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
