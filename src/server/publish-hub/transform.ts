/**
 * 발행 허브 H1 — 기본 콘텐츠 → 플랫폼별 미리보기 변환과 발행 전 검사(순수 함수, 시험 대상).
 * 설계: .ai/results/BE-PUBLISH-HUB-DESIGN-20261209-CC-BACKEND-01.md 2·3절.
 * - 본문은 HTML 한 가지. 저장 전에 sanitizeHubHtml로 허용 태그만 남긴다.
 * - 글자 수 자르기는 글자(자소 묶음) 경계에서만 자르고, 길이는 코드 포인트로 센다(한글·이모지가 깨지지 않게).
 * - 이 모듈은 네트워크·DB·process.env를 쓰지 않는다.
 */
import * as cheerio from "cheerio";
import { isTag, isText, type AnyNode, type ParentNode } from "domhandler";

/** 감싸개 없이 조각으로 읽는다(본문의 </div>·</body>가 감싸개를 닫아 뒤 글이 사라지지 않게). */
const loadFragment = (html: string) => cheerio.load(html, null, false);

export const HUB_PLATFORMS = ["wordpress", "tistory", "naver_blog", "instagram", "threads"] as const;
export type HubPlatform = (typeof HUB_PLATFORMS)[number];
export const isHubPlatform = (v: unknown): v is HubPlatform => typeof v === "string" && (HUB_PLATFORMS as readonly string[]).includes(v);

export const HUB_LIMITS = Object.freeze({
  title: 200,
  summary: 300,
  body: 200_000,
  tags: 30,
  tag: 30,
  images: 10,
  alt: 200,
  instagramCaption: 2200,
  instagramHashtags: 30,
  threadsText: 500,
});

export type HubImage = { path: string; alt?: string };
export type HubItemInput = {
  title: string;
  bodyHtml: string;
  summary: string;
  tags: readonly string[];
  images: readonly HubImage[];
  coverIndex: number | null;
  linkUrl: string | null;
};

export type WordpressPreview = { title: string; content_html: string; excerpt: string; tags: string[]; images: HubImage[]; featured_index: number | null };
/** 네이버·티스토리. images: 원문 사진(순서 그대로, 발행 때 공개 사본 주소로 바꿔 본문 끝에 붙임). 옛 줄(칸 없음)은 빈 목록으로 읽는다. */
export type BlogPreview = { title: string; content_html: string; tags: string[]; images: HubImage[] };
export type InstagramPreview = { caption: string; images: HubImage[] };
export type ThreadsPreview = { text: string; image: HubImage | null };
export type HubPreview = WordpressPreview | BlogPreview | InstagramPreview | ThreadsPreview;

// ---------------------------------------------------------------- 글자 단위
const segmenter = new Intl.Segmenter("ko", { granularity: "grapheme" });

/** 코드 포인트 수(한글 한 글자 = 1). */
export const charCount = (s: string): number => Array.from(s).length;

/** max 코드 포인트 안으로 자른다. 잘렸으면 끝에 ellipsis(길이 포함). 자소 묶음 중간은 자르지 않는다. */
export function cutChars(s: string, max: number, ellipsis = "…"): string {
  if (charCount(s) <= max) return s;
  const room = Math.max(0, max - charCount(ellipsis));
  let out = "";
  let used = 0;
  for (const { segment } of segmenter.segment(s)) {
    const len = charCount(segment);
    if (used + len > room) break;
    out += segment;
    used += len;
  }
  return out.replace(/\s+$/u, "") + ellipsis;
}

// ---------------------------------------------------------------- HTML 정리
const KEEP = new Set(["p", "h2", "h3", "h4", "strong", "em", "a", "ul", "ol", "li", "blockquote", "img", "figure", "figcaption", "br", "hr"]);
const RENAME: Record<string, string> = { b: "strong", i: "em", h1: "h2", h5: "h4", h6: "h4" };
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "noscript", "template", "svg", "math", "form", "input", "button", "select", "textarea", "head", "title", "meta", "link"]);
const HTTPS_URL = /^https:\/\/[^\s<>"']{1,2000}$/;

/**
 * 허용 태그(p, h2~h4, strong, em, a[href https], ul/ol/li, blockquote, img[src https·alt], figure/figcaption, br, hr)만 남긴다.
 * 그 밖의 태그는 글자만 남기고 벗긴다. script·style·iframe 등은 내용째 지운다. 속성은 허용한 것만, 주소는 https만.
 */
export function sanitizeHubHtml(html: string): string {
  const $ = loadFragment(html);
  const root = $.root().get(0) as ParentNode | undefined;
  if (!root) return "";
  // 안쪽부터(자식 먼저) 처리해야 벗긴 뒤에도 자식이 남는다. cheerio에서 script·style은 type이 "tag"가 아니므로 isTag로 본다.
  const clean = (parent: ParentNode) => {
    for (const node of [...parent.children]) {
      if (isText(node)) continue;
      if (!isTag(node)) {
        $(node).remove(); // 주석·doctype·CDATA 등
        continue;
      }
      let name = node.name.toLowerCase();
      if (DROP_WITH_CONTENT.has(name)) {
        $(node).remove();
        continue;
      }
      clean(node);
      const renamed = RENAME[name];
      if (renamed) {
        node.name = renamed;
        name = renamed;
      }
      if (!KEEP.has(name)) {
        $(node).replaceWith($(node).contents());
        continue;
      }
      const attrs = { ...node.attribs };
      for (const k of Object.keys(attrs)) delete node.attribs[k];
      if (name === "a") {
        const href = (attrs.href ?? "").trim();
        if (HTTPS_URL.test(href)) {
          node.attribs.href = href;
          node.attribs.rel = "noopener noreferrer";
        } else {
          $(node).replaceWith($(node).contents());
        }
      } else if (name === "img") {
        const src = (attrs.src ?? "").trim();
        if (!HTTPS_URL.test(src)) {
          $(node).remove();
          continue;
        }
        node.attribs.src = src;
        const alt = (attrs.alt ?? "").replace(/[<>"`]/g, "").trim();
        if (alt) node.attribs.alt = cutChars(alt, HUB_LIMITS.alt, "");
      }
    }
  };
  clean(root);
  return ($.root().html() ?? "").trim();
}

const BLOCK = new Set(["p", "h2", "h3", "h4", "li", "blockquote", "figure", "figcaption", "ul", "ol", "hr", "div"]);

/** 본문 HTML → 읽기용 글자(블록마다 줄바꿈, 공백 정리). */
export function htmlToText(html: string): string {
  const $ = loadFragment(html);
  const parts: string[] = [];
  const walk = (node: AnyNode) => {
    if (isText(node)) {
      parts.push(node.data);
      return;
    }
    if (!isTag(node)) return;
    const name = node.name.toLowerCase();
    if (name === "br") {
      parts.push("\n");
      return;
    }
    if (name === "img" || DROP_WITH_CONTENT.has(name)) return;
    const block = BLOCK.has(name);
    if (block) parts.push("\n");
    for (const c of node.children) walk(c);
    if (block) parts.push("\n");
  };
  for (const c of $.root().contents().toArray()) walk(c);
  return parts
    .join("")
    .replace(/\u00A0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

// ---------------------------------------------------------------- 태그
/** 앞뒤 공백·앞머리 #·빈 값 정리, 겹침 제거(처음 순서). DB 함수와 같은 규칙. */
export function normalizeTags(tags: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.replace(/^#+/, "").trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** 해시태그로 쓸 수 있는 글자만(띄어쓰기·문장 부호 빼기). */
const hashtagOf = (t: string): string => t.replace(/[^\p{L}\p{N}_]/gu, "");

// ---------------------------------------------------------------- 플랫폼별 변환
function leadText(item: HubItemInput): string {
  const s = item.summary.trim();
  return s || htmlToText(item.bodyHtml).replace(/\n+/g, " ");
}

export function buildPreview(platform: HubPlatform, item: HubItemInput): HubPreview {
  const tags = normalizeTags(item.tags);
  switch (platform) {
    case "wordpress":
      return {
        title: item.title.trim(),
        content_html: item.bodyHtml,
        excerpt: item.summary.trim(),
        tags,
        images: item.images.map((i) => ({ ...i })),
        featured_index: item.coverIndex,
      };
    case "tistory":
    case "naver_blog":
      return { title: item.title.trim(), content_html: item.bodyHtml, tags, images: item.images.map((i) => ({ ...i })) };
    case "instagram": {
      const hashtags = tags.map(hashtagOf).filter(Boolean).slice(0, HUB_LIMITS.instagramHashtags).map((t) => `#${t}`);
      const tail = hashtags.length ? `\n\n${hashtags.join(" ")}` : "";
      const head = cutChars(leadText(item), Math.max(0, HUB_LIMITS.instagramCaption - charCount(tail)));
      return { caption: head + tail, images: item.images.map((i) => ({ ...i })) };
    }
    case "threads": {
      const link = item.linkUrl ? `\n${item.linkUrl}` : "";
      const base = item.summary.trim() || [item.title.trim(), htmlToText(item.bodyHtml).replace(/\n+/g, " ")].filter(Boolean).join("\n");
      const text = cutChars(base, Math.max(0, HUB_LIMITS.threadsText - charCount(link))) + link;
      const cover = item.coverIndex !== null ? item.images[item.coverIndex] : undefined;
      return { text, image: cover ? { ...cover } : null };
    }
  }
}

// ---------------------------------------------------------------- 미리보기 형식 검사(저장 전) + 발행 전 막는 조건
export type HubBlock = { code: string; message: string };

const isStr = (v: unknown): v is string => typeof v === "string";
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const IMAGE_PATH = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,499}$/;

function parseImages(v: unknown): HubImage[] | null {
  if (!Array.isArray(v) || v.length > HUB_LIMITS.images) return null;
  const out: HubImage[] = [];
  for (const raw of v) {
    const o = obj(raw);
    if (!o || !isStr(o.path) || !IMAGE_PATH.test(o.path) || /(^|\/)\.\.?(\/|$)/.test(o.path)) return null;
    if (o.alt !== undefined && (!isStr(o.alt) || charCount(o.alt) > HUB_LIMITS.alt)) return null;
    out.push(o.alt === undefined ? { path: o.path } : { path: o.path, alt: o.alt });
  }
  return out;
}
const parseTags = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length <= HUB_LIMITS.tags && v.every((t) => isStr(t) && t.trim() !== "" && charCount(t) <= HUB_LIMITS.tag) ? (v as string[]) : null;

/** 관리자가 고친 미리보기의 모양을 확인하고 정리한 값을 돌려준다. 모양이 틀리면 null. */
export function parsePreview(platform: HubPlatform, raw: unknown): HubPreview | null {
  const o = obj(raw);
  if (!o) return null;
  switch (platform) {
    case "wordpress": {
      const images = parseImages(o.images);
      const tags = parseTags(o.tags);
      const fi = o.featured_index;
      if (!isStr(o.title) || !isStr(o.content_html) || !isStr(o.excerpt) || !images || !tags) return null;
      if (fi !== null && !(Number.isInteger(fi) && (fi as number) >= 0 && (fi as number) < images.length)) return null;
      return { title: o.title, content_html: sanitizeHubHtml(o.content_html), excerpt: o.excerpt, tags, images, featured_index: fi as number | null };
    }
    case "tistory":
    case "naver_blog": {
      const tags = parseTags(o.tags);
      // 옛 줄(사진 칸 없음)은 빈 목록. 칸이 있는데 모양이 틀리면 거절.
      const images = o.images === undefined ? [] : parseImages(o.images);
      if (!isStr(o.title) || !isStr(o.content_html) || !tags || !images) return null;
      return { title: o.title, content_html: sanitizeHubHtml(o.content_html), tags, images };
    }
    case "instagram": {
      const images = parseImages(o.images);
      if (!isStr(o.caption) || !images) return null;
      return { caption: o.caption, images };
    }
    case "threads": {
      if (!isStr(o.text)) return null;
      if (o.image === null) return { text: o.text, image: null };
      const one = parseImages([o.image]);
      return one ? { text: o.text, image: one[0]! } : null;
    }
  }
}

/** 발행 전 막는 조건(내용만). 스위치·계정 연결은 발행기가 따로 본다. 빈 배열이면 통과. */
export function previewBlocks(platform: HubPlatform, preview: HubPreview): HubBlock[] {
  const out: HubBlock[] = [];
  const need = (cond: boolean, code: string, message: string) => {
    if (!cond) out.push({ code, message });
  };
  if (platform === "wordpress" || platform === "tistory" || platform === "naver_blog") {
    const p = preview as BlogPreview;
    const t = p.title.trim();
    need(t.length > 0 && charCount(t) <= HUB_LIMITS.title, "TITLE_REQUIRED", "제목을 1~200자로 적어 주세요.");
    need(htmlToText(p.content_html).length > 0 || /<img\s/i.test(p.content_html), "BODY_REQUIRED", "본문이 비어 있습니다.");
    need(charCount(p.content_html) <= HUB_LIMITS.body, "BODY_TOO_LONG", "본문이 너무 깁니다.");
    need((p.images?.length ?? 0) <= HUB_LIMITS.images, "TOO_MANY_IMAGES", "사진은 10장까지입니다.");
  } else if (platform === "instagram") {
    const p = preview as InstagramPreview;
    need(p.images.length >= 1, "IMAGE_REQUIRED", "인스타그램은 사진이 1장 이상 있어야 합니다.");
    need(p.images.length <= HUB_LIMITS.images, "TOO_MANY_IMAGES", "인스타그램 사진은 10장까지입니다.");
    need(charCount(p.caption) <= HUB_LIMITS.instagramCaption, "CAPTION_TOO_LONG", "인스타그램 글은 2,200자까지입니다.");
    const tagCount = (p.caption.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;
    need(tagCount <= HUB_LIMITS.instagramHashtags, "TOO_MANY_HASHTAGS", "인스타그램 해시태그는 30개까지입니다.");
  } else {
    const p = preview as ThreadsPreview;
    need(p.text.trim().length > 0, "TEXT_REQUIRED", "쓰레드 글이 비어 있습니다.");
    need(charCount(p.text) <= HUB_LIMITS.threadsText, "TEXT_TOO_LONG", "쓰레드 글은 500자까지입니다.");
  }
  return out;
}

/** 원문 화면의 전체 상태(줄들을 모아 계산). */
export type HubTargetStatus = "draft" | "queued" | "publishing" | "published" | "needs_human" | "failed" | "unknown" | "cancelled";
export type HubOverall = "none" | "draft" | "in_progress" | "all_published" | "needs_check" | "needs_human";
export function overallStatus(statuses: readonly HubTargetStatus[]): HubOverall {
  const live = statuses.filter((s) => s !== "cancelled");
  if (live.length === 0) return "none";
  if (live.some((s) => s === "failed" || s === "unknown")) return "needs_check";
  if (live.some((s) => s === "needs_human")) return "needs_human";
  if (live.some((s) => s === "queued" || s === "publishing")) return "in_progress";
  if (live.every((s) => s === "published")) return "all_published";
  return "draft";
}

const escAttr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/**
 * 네이버·티스토리 본문 + 원문 사진(순서 그대로 본문 끝). urls는 images와 같은 순서의 공개 사본 주소(https만).
 * 사진 수와 주소 수가 다르거나 https가 아니면 null(조용히 빼지 않음 → 부르는 쪽이 보내지 않음).
 */
export function blogHtmlWithImages(contentHtml: string, images: readonly HubImage[], urls: readonly string[]): string | null {
  if (images.length !== urls.length || urls.some((u) => typeof u !== "string" || !u.startsWith("https://"))) return null;
  return contentHtml + images.map((img, i) => `<p><img src="${escAttr(urls[i]!)}" alt="${escAttr(img.alt ?? "")}"></p>`).join("");
}
