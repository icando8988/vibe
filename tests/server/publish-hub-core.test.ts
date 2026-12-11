/**
 * 발행 허브 H1 서버 시험: 변환(HTML 정리·글자 자르기·플랫폼별 미리보기·막는 조건), 워드프레스 비밀번호 봉투, 관리자 서버 함수.
 * 비밀번호·키는 모두 시험용 가짜 값. 네트워크 없음.
 */
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { parseKeyring, type KeyringResult } from "@/server/distribution/connections/crypto";
import {
  buildPreview,
  charCount,
  cutChars,
  htmlToText,
  normalizeTags,
  overallStatus,
  parsePreview,
  previewBlocks,
  sanitizeHubHtml,
  type HubItemInput,
  type InstagramPreview,
  type ThreadsPreview,
  type WordpressPreview,
} from "@/server/publish-hub/transform";
import { decryptWpPassword, encryptWpPassword, normalizeWpAppPassword } from "@/server/publish-hub/wp-password";
import * as core from "@/server/publish-hub/core";

const ADMIN = "55555555-5555-4555-8555-555555555555";
const ITEM = "66666666-6666-4666-8666-666666666666";
const TGT = "77777777-7777-4777-8777-777777777777";
const ring = (raw: string) => {
  const r = parseKeyring(raw);
  if (r.status !== "ok") throw new Error("keyring");
  return r.keyring;
};
const R1 = ring(`v1:${randomBytes(32).toString("base64")}`);
const R2 = ring(`v2:${randomBytes(32).toString("base64")}`);
const FAKE_PW = "abcd EFGH 1234 ijkl MNOP 5678";
const FAKE_PW_PLAIN = "abcdEFGH1234ijklMNOP5678";

const base: HubItemInput = {
  title: "  원더풀 오디세이 1일차  ",
  bodyHtml: "<h2>출발</h2><p>오늘 <strong>38.5km</strong>를 달렸습니다.</p><p>내일도 갑니다.</p>",
  summary: "",
  tags: ["#여행", "달리기", "여행", "  "],
  images: [{ path: "hub/a.jpg", alt: "출발점" }, { path: "hub/b.jpg" }],
  coverIndex: 1,
  linkUrl: "https://wonderfulodyssey.com/stories/day-1",
};

describe("글자 단위 자르기", () => {
  it("한글은 한 글자 = 1, 이모지 묶음은 중간에서 자르지 않음", () => {
    expect(charCount("가나다")).toBe(3);
    expect(cutChars("가나다라마", 5)).toBe("가나다라마");
    expect(cutChars("가나다라마바", 5)).toBe("가나다라…");
    const fam = "👨‍👩‍👧";
    const out = cutChars(`가${fam}나다`, 4);
    expect(out === "가…" || out.startsWith(`가${fam}`)).toBe(true);
    expect(out).not.toMatch(/‍…$/);
    expect(charCount(cutChars("가".repeat(600), 500))).toBe(500);
  });
});

describe("HTML 정리", () => {
  it("허용 태그만 남기고 script·style·iframe은 내용째, 그 밖은 글자만", () => {
    const out = sanitizeHubHtml(`<p onclick="x()">안녕<script>alert(1)</script></p><style>p{}</style><iframe src="https://x"></iframe><div><span style="color:red">글자</span></div><!-- 주석 -->`);
    expect(out).toBe("<p>안녕</p>글자");
  });
  it("링크는 https만(rel 붙임), javascript:·http는 글자만, 사진은 https만", () => {
    const out = sanitizeHubHtml(`<a href="https://a.com/x">가</a><a href="javascript:alert(1)">나</a><a href="http://b.com">다</a><img src="https://c.com/i.jpg" alt="사진" onerror="x"><img src="data:image/png;base64,AAAA">`);
    expect(out).toBe(`<a href="https://a.com/x" rel="noopener noreferrer">가</a>나다<img src="https://c.com/i.jpg" alt="사진">`);
  });
  it("b·i·h1은 strong·em·h2로 바꾼다", () => {
    expect(sanitizeHubHtml("<h1>제목</h1><b>굵게</b><i>기울임</i>")).toBe("<h2>제목</h2><strong>굵게</strong><em>기울임</em>");
  });
  it("우회 시도: 대문자·겹친 태그·모르는 태그 안 script·svg·doctype·CDATA·속성 안 따옴표", () => {
    const cases = [
      `<SCRIPT>alert(1)</SCRIPT>가`,
      `<section><div><script>alert(1)</script></div>가</section>`,
      `<scr<script>x</script>ipt>alert(1)</script>가`,
      `<svg onload="alert(1)"><circle/></svg>가`,
      `<!DOCTYPE html>가`,
      `<![CDATA[<script>x</script>]]>가`,
      `<p title="&quot;><script>x</script>">가</p>`,
      `<img src="https://a.com/i.jpg" alt='"><script>x</script>'>가`,
      `<a href=" javascript:alert(1)">가</a>`,
      `<a href="https://a.com" onmouseover="x">가</a>`,
    ];
    for (const c of cases) {
      const out = sanitizeHubHtml(c);
      expect(out, c).not.toMatch(/<script|<svg|onload|onmouseover|javascript:|<!/i);
      expect(out, c).toContain("가");
      // 한 번 더 정리해도 같음(멱등)
      expect(sanitizeHubHtml(out), c).toBe(out);
    }
  });
  it("본문에 </div>·</body>·</html>·<head>가 섞여도 뒤 글이 사라지지 않음(감싸개 없이 조각으로)", () => {
    const cases: [string, string, string][] = [
      ["<p>a</p></div><p>뒤</p>", "<p>a</p><p>뒤</p>", "a\n뒤"],
      ["<p>a</p></body></html><p>뒤</p>", "<p>a</p><p>뒤</p>", "a\n뒤"],
      ["<html><body><p>a</p></body></html>", "<p>a</p>", "a"],
      ["<div><p>a</p></div></div></div><p>b</p><script>x</script>", "<p>a</p><p>b</p>", "a\nb"],
      ["<body><p>a</p></body>뒤 글", "<p>a</p>뒤 글", "a\n뒤 글"],
      ['<p>a</p><div id="hub-root"></div>c', "<p>a</p>c", "a\nc"],
      ["<p>a</p><head><title>t</title></head><p>b</p>", "<p>a</p><p>b</p>", "a\nb"],
    ];
    for (const [html, clean, text] of cases) {
      expect(sanitizeHubHtml(html), html).toBe(clean);
      expect(sanitizeHubHtml(clean), html).toBe(clean);
      expect(htmlToText(html), html).toBe(text);
    }
  });
  it("본문 → 글자: 블록마다 한 줄, 사진·script 빠짐", () => {
    expect(htmlToText(base.bodyHtml)).toBe("출발\n오늘 38.5km를 달렸습니다.\n내일도 갑니다.");
    expect(htmlToText("<p>가<script>비밀</script>나</p>")).toBe("가나");
  });
});

describe("플랫폼별 미리보기", () => {
  it("태그 정리(# 빼기·빈 값·겹침)", () => {
    expect(normalizeTags(base.tags)).toEqual(["여행", "달리기"]);
  });
  it("워드프레스: 본문 그대로·소개는 요약·대표 사진 번호", () => {
    const p = buildPreview("wordpress", base) as WordpressPreview;
    expect(p).toMatchObject({ title: "원더풀 오디세이 1일차", content_html: base.bodyHtml, excerpt: "", tags: ["여행", "달리기"], featured_index: 1 });
    expect(p.images).toHaveLength(2);
  });
  it("인스타: 요약이 비면 본문 글자 + 해시태그, 2,200자 안", () => {
    const p = buildPreview("instagram", base) as InstagramPreview;
    expect(p.caption).toBe("출발 오늘 38.5km를 달렸습니다. 내일도 갑니다.\n\n#여행 #달리기");
    const long = buildPreview("instagram", { ...base, summary: "가".repeat(300), bodyHtml: "" }) as InstagramPreview;
    expect(long.caption.endsWith("#여행 #달리기")).toBe(true);
    const huge = buildPreview("instagram", { ...base, summary: "", bodyHtml: `<p>${"나".repeat(5000)}</p>` }) as InstagramPreview;
    expect(charCount(huge.caption)).toBeLessThanOrEqual(2200);
    expect(huge.caption.endsWith("#여행 #달리기")).toBe(true);
  });
  it("쓰레드: 500자 안, 링크는 끝에 그대로, 대표 사진", () => {
    const p = buildPreview("threads", { ...base, summary: "다".repeat(800) }) as ThreadsPreview;
    expect(charCount(p.text)).toBe(500);
    expect(p.text.endsWith(`…\n${base.linkUrl}`)).toBe(true);
    expect(p.image).toEqual({ path: "hub/b.jpg" });
    const noSum = buildPreview("threads", { ...base, linkUrl: null, coverIndex: null }) as ThreadsPreview;
    expect(noSum.text.startsWith("원더풀 오디세이 1일차\n출발")).toBe(true);
    expect(noSum.image).toBeNull();
  });
  it("막는 조건: 인스타 사진 0장·쓰레드 501자·블로그 빈 본문", () => {
    expect(previewBlocks("instagram", { caption: "글", images: [] }).map((b) => b.code)).toEqual(["IMAGE_REQUIRED"]);
    expect(previewBlocks("threads", { text: "가".repeat(501), image: null }).map((b) => b.code)).toEqual(["TEXT_TOO_LONG"]);
    expect(previewBlocks("naver_blog", { title: "제목", content_html: "<p> </p>", tags: [], images: [] }).map((b) => b.code)).toEqual(["BODY_REQUIRED"]);
    expect(previewBlocks("wordpress", buildPreview("wordpress", base))).toEqual([]);
    const tags31 = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ");
    expect(previewBlocks("instagram", { caption: tags31, images: [{ path: "a.jpg" }] }).map((b) => b.code)).toEqual(["TOO_MANY_HASHTAGS"]);
  });
  it("관리자가 고친 미리보기 모양 확인: 상대 경로 사진·잘못된 대표 번호는 거절, 본문은 다시 정리", () => {
    expect(parsePreview("instagram", { caption: "x", images: [{ path: "../etc/passwd" }] })).toBeNull();
    expect(parsePreview("wordpress", { title: "t", content_html: "", excerpt: "", tags: [], images: [], featured_index: 0 })).toBeNull();
    const p = parsePreview("tistory", { title: "t", content_html: "<p>가<script>x</script></p>", tags: ["a"] });
    expect(p).toEqual({ title: "t", content_html: "<p>가</p>", tags: ["a"], images: [] });
    expect(parsePreview("threads", { text: "가", image: null })).toEqual({ text: "가", image: null });
  });
  it("전체 상태 모으기", () => {
    expect(overallStatus([])).toBe("none");
    expect(overallStatus(["published", "published", "cancelled"])).toBe("all_published");
    expect(overallStatus(["published", "unknown"])).toBe("needs_check");
    expect(overallStatus(["published", "needs_human"])).toBe("needs_human");
    expect(overallStatus(["queued", "published"])).toBe("in_progress");
    expect(overallStatus(["draft"])).toBe("draft");
  });
});

describe("워드프레스 응용 프로그램 비밀번호 봉투", () => {
  it("공백(띄어쓰기·nbsp·줄바꿈)을 빼고 24자 영문·숫자만", () => {
    expect(normalizeWpAppPassword(FAKE_PW)).toBe(FAKE_PW_PLAIN);
    expect(normalizeWpAppPassword(` ${FAKE_PW_PLAIN.slice(0, 12)}\u00A0${FAKE_PW_PLAIN.slice(12)}\n`)).toBe(FAKE_PW_PLAIN);
    expect(normalizeWpAppPassword("abcd")).toBeNull();
    expect(normalizeWpAppPassword(`${FAKE_PW_PLAIN.slice(0, 23)}!`)).toBeNull();
    expect(normalizeWpAppPassword(123)).toBeNull();
  });
  it("암호화 왕복, 원문이 봉투에 없음, 다른 키·변조는 null", () => {
    const e = encryptWpPassword(R1, FAKE_PW_PLAIN);
    expect(JSON.stringify(e)).not.toContain(FAKE_PW_PLAIN);
    expect(e.nonce).toMatch(/^[A-Za-z0-9+/]{16}$/);
    expect(e.tag).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(decryptWpPassword(R1, e)).toBe(FAKE_PW_PLAIN);
    expect(decryptWpPassword(R2, e)).toBeNull();
    expect(decryptWpPassword(R1, { ...e, ciphertext: Buffer.from("x".repeat(24)).toString("base64") })).toBeNull();
  });
});

// ---------------------------------------------------------------- 서버 함수(가짜 rpc)
type Call = { fn: string; args: Record<string, unknown> };
function mk(handler: (fn: string, args: Record<string, unknown>) => { data: unknown; error: unknown } | Promise<{ data: unknown; error: unknown }>, keyring: KeyringResult = { status: "ok", keyring: R1 }) {
  const calls: Call[] = [];
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    calls.push({ fn, args });
    return handler(fn, args);
  });
  const deps: core.HubDeps = { getClient: () => ({ rpc }), loadKeyring: () => keyring };
  return { deps, calls, rpc };
}
const itemRow = (o: Record<string, unknown> = {}) => ({
  id: ITEM, title: "제목", body_html: "<p>본문</p>", summary: "", tags: [], images: [{ path: "hub/a.jpg" }], cover_index: null, link_url: null,
  version: 1, created_by: ADMIN, created_at: "2026-12-09T10:00:00Z", updated_at: "2026-12-09T10:00:00Z", archived_at: null, ...o,
});
const targetRow = (o: Record<string, unknown> = {}) => ({
  id: TGT, item_id: ITEM, platform: "threads", preview: { text: "글", image: null }, status: "draft", scheduled_at: null, queued_at: null,
  kit_ref: null, external_id: null, external_url: null, error_code: null, error_message: null, final_attempts: 0, resend_approvals: 0,
  final_sent: false, published_at: null, version: 1, updated_at: "2026-12-09T10:00:00Z", ...o,
});

describe("채널 초안 원문 판 칸", () => {
  it("DB가 준 원문 판, 지금 판, 낡음, 손 고침을 그대로 읽는다", () => {
    expect(core.parseTarget(targetRow({ source_version: 2, latest_version: 3, stale: true, edited: true }))).toMatchObject({
      sourceVersion: 2, latestVersion: 3, stale: true, edited: true,
    });
    expect(core.parseTarget(targetRow({ source_version: 3, latest_version: 3, stale: false, edited: false }))).toMatchObject({
      sourceVersion: 3, latestVersion: 3, stale: false, edited: false,
    });
  });
  it("공통 원문 전 초안(칸 없음)도 실패가 아니라 null과 false", () => {
    const t = core.parseTarget(targetRow());
    expect(t).not.toBeNull();
    expect(t).toMatchObject({ sourceVersion: null, latestVersion: null, stale: false, edited: false });
  });
  it("모양이 틀린 값은 null과 false로, 초안 자체는 살린다", () => {
    for (const bad of [0, -1, 1.5, "2", null, true, Number.NaN]) {
      const t = core.parseTarget(targetRow({ source_version: bad, latest_version: bad, stale: "true", edited: 1 }));
      expect(t).toMatchObject({ id: TGT, sourceVersion: null, latestVersion: null, stale: false, edited: false });
    }
  });
  it("상세 조회(getItem) 결과에도 네 칸이 실린다", async () => {
    const { deps } = mk(() => ({ data: { ok: true, item: itemRow({ version: 4 }), targets: [targetRow({ source_version: 2, latest_version: 4, stale: true, edited: false })] }, error: null }));
    const out = await core.getItem(deps, { actorId: ADMIN, itemId: ITEM });
    if (!out.ok) throw new Error("x");
    expect(out.data.targets[0]).toMatchObject({ sourceVersion: 2, latestVersion: 4, stale: true, edited: false });
  });
});

describe("서버 함수", () => {
  it("원문 저장: 본문을 정리해서 보내고, 새로 만들기는 판 번호 없이", async () => {
    const { deps, calls } = mk(() => ({ data: { ok: true, item: itemRow() }, error: null }));
    const out = await core.saveItem(deps, { actorId: ADMIN, title: "제목", bodyHtml: "<p>본문<script>x</script></p>", summary: null, tags: ["a"], images: [], coverIndex: null, linkUrl: null });
    expect(out.ok).toBe(true);
    expect(calls[0]!.fn).toBe("publish_hub_save_item");
    expect(calls[0]!.args).toMatchObject({ p_item_id: null, p_expected_version: null, p_body_html: "<p>본문</p>", p_summary: "" });
  });
  it("고치기는 판 번호 필수, DB 거절 문장은 그대로, 42501은 관리자 아님", async () => {
    const { deps, rpc } = mk(() => ({ data: { ok: false, code: "CONFLICT", message: "다른 곳에서 먼저 고쳤습니다." }, error: null }));
    expect(await core.saveItem(deps, { actorId: ADMIN, itemId: ITEM, title: "t", bodyHtml: "", summary: "", tags: [], images: [], coverIndex: null, linkUrl: null })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(rpc).not.toHaveBeenCalled();
    expect(await core.saveItem(deps, { actorId: ADMIN, itemId: ITEM, expectedVersion: 1, title: "t", bodyHtml: "", summary: "", tags: [], images: [], coverIndex: null, linkUrl: null })).toEqual({ ok: false, code: "CONFLICT", message: "다른 곳에서 먼저 고쳤습니다." });
    const denied = mk(() => ({ data: null, error: { code: "42501", message: "actor is not an approved distribution admin" } }));
    expect(await core.getItem(denied.deps, { actorId: ADMIN, itemId: ITEM })).toEqual({ ok: false, code: "DENIED", message: "승인된 관리자만 할 수 있습니다." });
    const none = { getClient: () => null, loadKeyring: () => ({ status: "not_configured" }) as KeyringResult };
    expect((await core.listItems(none, { actorId: ADMIN })).ok).toBe(false);
  });
  it("발행 누름: 막는 조건이 있으면 DB에 queue를 보내지 않고 플랫폼별 이유", async () => {
    const { deps, calls } = mk((fn) =>
      fn === "publish_hub_get_item"
        ? { data: { ok: true, item: itemRow(), targets: [targetRow({ platform: "instagram", preview: { caption: "글", images: [] } }), targetRow({ id: "88888888-8888-4888-8888-888888888888", platform: "threads" })] }, error: null }
        : { data: { ok: true, targets: [] }, error: null },
    );
    const out = await core.queuePublish(deps, { actorId: ADMIN, itemId: ITEM, platforms: ["instagram", "threads", "wordpress"] });
    expect(out).toMatchObject({ ok: false, code: "BLOCKED" });
    if (out.ok) throw new Error("x");
    expect(out.blocks?.instagram?.map((b) => b.code)).toEqual(["IMAGE_REQUIRED"]);
    expect(out.blocks?.wordpress?.map((b) => b.code)).toEqual(["PREVIEW_MISSING"]);
    expect(out.blocks?.threads).toBeUndefined();
    expect(calls.map((c) => c.fn)).toEqual(["publish_hub_get_item"]);
  });
  it("발행 누름: 통과하면 겹친 플랫폼을 하나로·예약 시각은 ISO로", async () => {
    const { deps, calls } = mk((fn) =>
      fn === "publish_hub_get_item"
        ? { data: { ok: true, item: itemRow(), targets: [targetRow()] }, error: null }
        : { data: { ok: true, targets: [targetRow({ status: "queued", version: 2 })] }, error: null },
    );
    const out = await core.queuePublish(deps, { actorId: ADMIN, itemId: ITEM, platforms: ["threads", "threads"], scheduledAt: "2026-12-10T09:00:00+09:00" });
    expect(out.ok).toBe(true);
    expect(calls[1]!.args).toMatchObject({ p_platforms: ["threads"], p_scheduled_at: "2026-12-10T00:00:00.000Z" });
    expect(await core.queuePublish(deps, { actorId: ADMIN, itemId: ITEM, platforms: ["threads"], scheduledAt: "내일" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await core.queuePublish(deps, { actorId: ADMIN, itemId: ITEM, platforms: ["facebook"] })).toMatchObject({ code: "INVALID_INPUT" });
  });
  it("미리보기 저장은 모양을 먼저 확인", async () => {
    const { deps, rpc } = mk(() => ({ data: { ok: true, target: targetRow() }, error: null }));
    expect(await core.saveTarget(deps, { actorId: ADMIN, itemId: ITEM, platform: "threads", preview: { text: 1 } })).toMatchObject({ code: "INVALID_INPUT" });
    expect(rpc).not.toHaveBeenCalled();
    expect((await core.saveTarget(deps, { actorId: ADMIN, itemId: ITEM, platform: "threads", preview: { text: "글", image: null } })).ok).toBe(true);
  });
  it("사람 확인: 처리 이름은 셋만", async () => {
    const { deps, calls } = mk(() => ({ data: { ok: true, target: targetRow({ status: "published", external_url: "https://x.com/p/1" }) }, error: null }));
    expect(await core.resolveTarget(deps, { actorId: ADMIN, targetId: TGT, expectedVersion: 1, action: "retry_now" })).toMatchObject({ code: "INVALID_INPUT" });
    expect((await core.resolveTarget(deps, { actorId: ADMIN, targetId: TGT, expectedVersion: 1, action: "mark_published", externalUrl: " https://x.com/p/1 " })).ok).toBe(true);
    expect(calls[0]!.args).toMatchObject({ p_action: "mark_published", p_external_url: "https://x.com/p/1", p_reason: null });
  });
  it("워드프레스 비밀번호 저장: 공백 뺀 값을 봉투로만 보내고 응답·오류에 원문 없음", async () => {
    const { deps, calls } = mk(() => ({ data: [{ provider: "wordpress_app_password" }], error: null }));
    const out = await core.saveWordpressPassword(deps, { actorId: ADMIN, password: FAKE_PW });
    expect(out).toEqual({ ok: true, data: "saved" });
    expect(calls[0]!.fn).toBe("distribution_save_operator_api_key");
    expect(calls[0]!.args.p_provider).toBe("wordpress_app_password");
    expect(JSON.stringify(calls)).not.toContain(FAKE_PW_PLAIN);
    expect(JSON.stringify(calls)).not.toContain("abcd EFGH");
    const bad = await core.saveWordpressPassword(deps, { actorId: ADMIN, password: "abc" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.message).not.toContain("abc");
    const noKey = mk(() => ({ data: null, error: null }), { status: "not_configured" });
    expect(await core.saveWordpressPassword(noKey.deps, { actorId: ADMIN, password: FAKE_PW })).toMatchObject({ code: "NOT_CONFIGURED" });
    expect(noKey.rpc).not.toHaveBeenCalled();
  });
  it("워드프레스 비밀번호 읽기(서버 내부): 같은 키면 풀고, 다른 키·다른 provider 행·오류면 null", async () => {
    const e = encryptWpPassword(R1, FAKE_PW_PLAIN);
    const row = { provider: "wordpress_app_password", key_version: e.keyVersion, aad_version: 1, ciphertext: e.ciphertext, nonce: e.nonce, auth_tag: e.tag };
    expect(await core.readWordpressPassword(mk(() => ({ data: [{ ...row, provider: "openai_api_key" }, row], error: null })).deps)).toBe(FAKE_PW_PLAIN);
    expect(await core.readWordpressPassword(mk(() => ({ data: [row], error: null }), { status: "ok", keyring: R2 }).deps)).toBeNull();
    expect(await core.readWordpressPassword(mk(() => ({ data: [{ ...row, provider: "openai_api_key" }], error: null })).deps)).toBeNull();
    expect(await core.readWordpressPassword(mk(() => ({ data: null, error: { code: "x" } })).deps)).toBeNull();
  });
  it("허브 스위치: 워드프레스·티스토리만 바꾸고, 사유 필수, 판 충돌은 CONFLICT", async () => {
    const { deps, calls } = mk(() => ({ data: { scope: "wordpress", live_enabled: true, version: 2, changed: true }, error: null }));
    expect(await core.setHubSwitch(deps, { actorId: ADMIN, scope: "threads", enabled: true, expectedVersion: 1, reason: "x" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await core.setHubSwitch(deps, { actorId: ADMIN, scope: "wordpress", enabled: true, expectedVersion: 1, reason: "  " })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await core.setHubSwitch(deps, { actorId: ADMIN, scope: "wordpress", enabled: true, expectedVersion: 1, reason: "시험 켬" })).toEqual({ ok: true, data: { scope: "wordpress", liveEnabled: true, version: 2, changed: true } });
    expect(calls).toHaveLength(1);
    const conflict = mk(() => ({ data: null, error: { code: "40001" } }));
    expect(await core.setHubSwitch(conflict.deps, { actorId: ADMIN, scope: "tistory", enabled: false, expectedVersion: 3, reason: "끔" })).toMatchObject({ code: "CONFLICT" });
  });
});
