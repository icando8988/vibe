import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { load } from "cheerio";
import { describe, expect, it } from "vitest";
import { kitEditHref, kitPostsFor, parsePickQuery, pickerHref } from "@/app/admin/publish/_source/form";
import { PickImagesView, PickSourceView } from "@/app/admin/publish/_source/pick-view";
import { parseSourceList } from "@/components/common-source/parse";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const RK = "33333333-3333-4333-8333-333333333333";
const noop = async () => {};
const img = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `hub/${String(i).padStart(32, "a")}.jpg`, url: `https://x.test/${i}.jpg` }));
const src = (archived = false) => ({ id: U1, title: "원더풀 1일차", version: 3, archived });

describe("원문 고르기 주소", () => {
  it("채널 없거나 틀리면 null(기존 새 원문 화면)", () => {
    expect(parsePickQuery({})).toBeNull();
    expect(parsePickQuery({ channel: "hub" })).toBeNull();
  });
  it("검색어·커서·원문·오류·요청 키를 읽고 틀린 값은 버린다", () => {
    expect(parsePickQuery({ channel: "naver_blog", q: " 원더풀 ", cursor: `2026-12-10T01:00:00Z|${U1}`, source: U2, error: "IMAGE_IMPORT_FAILED", rk: RK })).toEqual({
      channel: "naver_blog", start: false, q: "원더풀", cursor: { updatedAt: "2026-12-10T01:00:00Z", id: U1 }, source: U2, error: { code: "IMAGE_IMPORT_FAILED" }, rk: RK,
    });
    const bad = parsePickQuery({ channel: "threads", cursor: "x|y", source: "z", rk: "w", error: "UNKNOWN", raw: "FAILED" })!;
    expect([bad.cursor, bad.source, bad.rk, bad.error]).toEqual([null, null, null, { code: "UNKNOWN", raw: "FAILED" }]);
  });
  it("주소 만들기는 빈 값을 빼고 순서 고정", () => {
    expect(pickerHref("threads", { source: U1, error: "ARCHIVED" })).toBe(`/admin/publish/new?channel=threads&source=${U1}&error=ARCHIVED`);
    expect(kitEditHref("naver_blog", "77")).toBe("/admin/automation/blog/posts/77/edit");
  });
  it("목록에서 이 채널 본인(mine) 키트 글 번호만", () => {
    const data = { sources: [{ id: U1, kit_posts: [{ channel: "threads", kit_post_id: "abc", mine: true }, { channel: "instagram", kit_post_id: "9", mine: true }] }, { id: U2, kit_posts: [{ channel: "threads", kit_post_id: "bad id", mine: true }] }] };
    expect(kitPostsFor(data, "threads")).toEqual({ [U1]: "abc" });
    expect(kitPostsFor(data, "instagram")).toEqual({ [U1]: "9" });
    expect(kitPostsFor(null, "threads")).toEqual({});
  });
  it("mine 표시가 없거나 참이 아니면 링크 없음, 남의 연결은 건너뛰고 같은 채널은 뒤(최신)가 앞선다", () => {
    const data = { sources: [
      { id: U1, kit_posts: [{ channel: "threads", kit_post_id: "theirs" }, { channel: "threads", kit_post_id: "old", mine: true }, { channel: "threads", kit_post_id: "new", mine: true }, { channel: "threads", source_version: 1, stale: false }] },
      { id: U2, kit_posts: [{ channel: "threads", kit_post_id: "x", mine: "true" }, { channel: "threads", source_version: 2, stale: true }] },
    ] };
    expect(kitPostsFor(data, "threads")).toEqual({ [U1]: "new" });
  });
});

describe("원문 고르기 화면", () => {
  it("남의 키트 초안만 있으면 만들기, 본인 키트 초안이나 허브 초안이 있으면 열기를 제공한다", () => {
    const raw = { ok: true, sources: [
      { ...src(), updated_at: "2026-12-10T01:00:00Z", kit_posts: [{ channel: "wordpress", source_version: 2 }] },
      { ...src(), id: U2, updated_at: "2026-12-10T01:00:00Z", kit_posts: [{ channel: "wordpress", mine: true, kit_post_id: RK }] },
      { ...src(), id: RK, updated_at: "2026-12-10T01:00:00Z", targets: [{ platform: "wordpress", status: "draft" }] },
    ] };
    const parsed = parseSourceList(raw);
    if (!parsed.ok) throw new Error("원문 목록을 읽지 못했습니다.");
    const h = renderToStaticMarkup(createElement(PickSourceView, { channel: "wordpress", sources: parsed.value.sources, kitPosts: kitPostsFor(raw, "wordpress"), query: "", nextCursor: null, error: null, action: noop }));
    const $ = load(h);
    expect($('button[name="source_id"]').map((_, button) => $(button).attr("value")).get()).toEqual([U1]);
    expect($('button[name="open_draft"]').map((_, button) => $(button).attr("value")).get()).toEqual([U2, RK]);
  });

  it("채널·키트 글 번호 숨은 칸과 오류 안내", () => {
    const h = renderToStaticMarkup(createElement(PickSourceView, { channel: "threads", sources: [], kitPosts: { [U1]: "abc" }, query: "", nextCursor: null, error: { code: "ARCHIVED" }, action: noop }));
    expect(h).toContain('<input type="hidden" name="channel" value="threads"/>');
    expect(h).toContain(`<input type="hidden" name="kit_post_${U1}" value="abc"/>`);
    expect(h).toContain('role="alert"');
  });
});

describe("사진 고르기 화면", () => {
  it("쓰레드: 라디오(기본 선택 없음)와 '사진 없이', 요청 키·판 번호", () => {
    const h = renderToStaticMarkup(createElement(PickImagesView, { channel: "threads", source: src(), images: img(2), requestKey: RK, error: null, action: noop }));
    expect(h.match(/type="radio"/g)).toHaveLength(3);
    expect(h).not.toContain("checked");
    expect(h).toContain('value="none"');
    expect(h).toContain(`name="request_key" value="${RK}"`);
    expect(h).toContain('name="source_version" value="3"');
  });
  it("사진 0장 원문은 '사진 없이'를 분명히 보낸다(쓰레드 none, 네이버 present만)", () => {
    const t = renderToStaticMarkup(createElement(PickImagesView, { channel: "threads", source: src(), images: [], requestKey: RK, error: null, action: noop }));
    expect(t).toContain('<input type="hidden" name="image_choice" value="none"/>');
    const n = renderToStaticMarkup(createElement(PickImagesView, { channel: "naver_blog", source: src(), images: [], requestKey: RK, error: null, action: noop }));
    expect(n).toContain('<input type="hidden" name="image_choice_present" value="1"/>');
    expect(n).not.toContain('name="image_choice"');
  });
  it("네이버: 체크 상자와 present 칸", () => {
    const h = renderToStaticMarkup(createElement(PickImagesView, { channel: "naver_blog", source: src(), images: img(3), requestKey: RK, error: null, action: noop }));
    expect(h.match(/type="checkbox"/g)).toHaveLength(3);
    expect(h).toContain('name="image_choice_present" value="1"');
  });
  it("보관된 원문은 만들기 양식 없이 안내만", () => {
    const h = renderToStaticMarkup(createElement(PickImagesView, { channel: "instagram", source: src(true), images: img(1), requestKey: RK, error: null, action: noop }));
    expect(h).toContain("보관된 원문입니다");
    expect(h).not.toContain("<form");
    expect(h).not.toContain('type="submit"');
  });
});
