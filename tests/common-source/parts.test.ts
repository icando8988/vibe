import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CHANNEL_LABEL, DRAFT_CHANNELS, LOCKED_STATUSES, errorView, fieldNames, formatUpdatedAt, parseRefreshResponse, requestKeyFor, toSourceError } from "@/components/common-source/labels";
import { SourcePicker, decodeCursor, encodeCursor } from "@/components/common-source/source-picker";
import { KitLinkBar } from "@/components/common-source/kit-link-bar";
import { RevisionList } from "@/components/common-source/revision-list";
import { IMAGE_RULE, ImageRuleNote, KIT_IMAGE_MAX, MultiImagePick, SingleImagePick } from "@/components/common-source/image-pick";
import { OverwriteConfirm, RefreshOutcomeView, SourceVersionBar } from "@/components/common-source/source-version-bar";
import { RequestKeyField, SourceErrorNotice } from "@/components/common-source/source-error";
import type { SourceErrorCode } from "@/components/common-source/types";
import { DRAFT_ARCHIVED, DRAFT_FRESH, DRAFT_STALE, DRAFT_STALE_EDITED, DRAFT_STALE_LOCKED, FAKE_SOURCES, KIT_ARCHIVED, KIT_LINKED, KIT_UNLINKED, NEXT_CURSOR, REVISIONS } from "./fixtures";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
// React는 value를 name보다 앞에 쓴다. 속성 순서와 상관없이 name·value·글자를 읽는다.
const attr = (tag: string, k: string) => new RegExp(` ${k}="([^"]*)"`).exec(tag)?.[1] ?? "";
const buttons = (s: string) => [...s.matchAll(/<button([^>]*)>([^<]+)<\/button>/g)].map((m) => `${attr(m[1] ?? "", "name")}=${attr(m[1] ?? "", "value")}:${m[2] ?? ""}`);

describe("이름표", () => {
  it("다섯 채널 이름은 §13.1 그대로, '자동화'를 붙이지 않는다", () => {
    expect(DRAFT_CHANNELS.map((c) => CHANNEL_LABEL[c])).toEqual(["쓰레드", "인스타", "네이버블로그", "티스토리", "워드프레스"]);
    expect(Object.values(CHANNEL_LABEL).join()).not.toContain("자동화");
  });

  it("갱신을 막는 상태는 계약 2-3 목록(queued·publishing·published·needs_human·unknown)", () => {
    expect([...LOCKED_STATUSES].sort()).toEqual(["needs_human", "published", "publishing", "queued", "unknown"]);
  });

  it("다시 시도 단추는 사진 옮기기 실패·사진 정리 중에만, 사진 오류는 모두 '저장하지 않았습니다'를 밝힌다(R2: 조용히 0장 저장 없음)", () => {
    const all: SourceErrorCode[] = ["ADMIN_ONLY", "NOT_FOUND", "VERSION_CONFLICT", "CONFLICT", "INVALID_INPUT", "REQUEST_KEY_REUSED", "TARGET_LOCKED", "LINK_EXISTS", "ARCHIVED", "IMAGE_SOURCE_UNSUPPORTED", "IMAGE_IMPORT_FAILED", "IMAGE_LIMIT", "IMAGE_DELETING", "IMAGE_MISSING", "SOURCE_MISMATCH", "IMAGE_CHANGED", "IMAGE_CHOICE_REQUIRED", "IMAGE_COUNT_MISMATCH", "ADAPTER_NOT_READY", "UNKNOWN"];
    expect(all.filter((code) => errorView({ code }).retry)).toEqual(["IMAGE_IMPORT_FAILED", "IMAGE_DELETING"]);
    for (const code of all.filter((c) => ["IMAGE_SOURCE_UNSUPPORTED", "IMAGE_IMPORT_FAILED", "IMAGE_LIMIT", "IMAGE_DELETING", "IMAGE_CHANGED", "SOURCE_MISMATCH"].includes(c))) expect(errorView({ code }).body).toContain("저장하지 않았습니다");
    expect(errorView({ code: "IMAGE_MISSING" }).body).toContain("초안은 그대로입니다");
    expect(errorView({ code: "IMAGE_SOURCE_UNSUPPORTED", imageIndex: 3 }).title).toBe("3번째 사진은 옮길 수 없습니다.");
    expect(errorView({ code: "IMAGE_LIMIT" }).body).toContain("쓰레드·인스타 글은 1장");
    for (const code of ["IMAGE_CHOICE_REQUIRED", "IMAGE_COUNT_MISMATCH"] as const) expect(errorView({ code }).body).toContain("만들지 않았습니다");
  });

  it("다시 시도면 같은 저장 키, 새 작업이면 새 키", () => {
    let n = 0;
    const make = () => `new-${++n}`;
    expect(requestKeyFor("k1", { code: "IMAGE_IMPORT_FAILED" }, make)).toBe("k1");
    expect(requestKeyFor("k1", { code: "IMAGE_DELETING" }, make)).toBe("k1");
    expect(requestKeyFor("k1", { code: "VERSION_CONFLICT" }, make)).toBe("new-1");
    expect(requestKeyFor("k1", null, make)).toBe("new-2");
    expect(requestKeyFor(null, { code: "IMAGE_IMPORT_FAILED" }, make)).toBe("new-3");
    expect(requestKeyFor(undefined, undefined)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("덮어쓰기 칸 이름(Backend Q5 고정값): 같은 이름은 한 번, other·모르는 칸은 '그 밖의 칸'", () => {
    expect(fieldNames(["title", "content_html", "excerpt", "tags", "images", "featured_index", "caption", "text", "image", "other", "zzz"])).toEqual(["제목", "본문", "요약", "태그", "사진", "대표 사진", "설명 글", "글", "그 밖의 칸"]);
    expect(fieldNames([])).toEqual([]);
  });

  it("고친 시각은 한국 시각", () => {
    expect(formatUpdatedAt("2026-12-10T12:30:00.000Z")).toBe("12월 10일 21:30");
    expect(formatUpdatedAt("없음")).toBe("");
  });
});

describe("원문 고르기", () => {
  it("새 원문 단추와 원문마다 버전·처음 쓴 곳·사진 수·고친 시각, 이미 있는 채널 초안은 '열기'로", () => {
    const s = html(createElement(SourcePicker, { channel: "instagram", sources: FAKE_SOURCES }));
    expect(s).toContain("<h2 id=\"cs-pick\">어떤 원문으로 시작할까요?</h2>");
    expect(buttons(s)).toEqual([
      "start=new:새 원문으로 쓰기",
      "intent=search:찾기",
      "open_draft=src-a:인스타 초안 열기",
      "source_id=src-b:이 원문으로 인스타 초안 만들기",
      "source_id=src-c:이 원문으로 인스타 초안 만들기",
    ]);
    expect(s).toContain("이 원문으로 만든 인스타 초안이 이미 있습니다.");
    expect(s).toContain(">원문 v3</span>");
    expect(s).toContain("<li>처음 쓴 곳 쓰레드</li>");
    expect(s).toContain("<li>처음 쓴 곳 발행 허브</li>");
    expect(s).toContain("<li>사진 2장</li>");
    expect(s).toContain("<li>사진 없음</li>");
    expect(s).toContain('<time dateTime="2026-12-10T12:30:00.000Z">12월 10일 21:30 고침</time>');
    expect(s).toContain("<li>쓰레드 발행됨</li><li>인스타 초안</li>");
    expect(s).toContain("<li>네이버블로그 실패</li><li>티스토리 직접 발행 대기</li><li>워드프레스 발행 차례</li>");
    // 단추마다 어느 원문인지 접근 이름 설명으로 잇는다
    expect(s).toContain('aria-describedby="cs-src-src-b"');
    expect(s).toContain('<h4 class="ds-cs-title" id="cs-src-src-b">');
    expect(s).not.toContain("자동화");
  });

  it("다음 쪽 커서는 updated_at|id 한 값, 망가진 값은 첫 쪽(null)", () => {
    expect(encodeCursor(NEXT_CURSOR)).toBe("2026-12-08T01:00:00.000Z|src-c");
    expect(decodeCursor("2026-12-08T01:00:00.000Z|src-c")).toEqual(NEXT_CURSOR);
    for (const bad of [null, "", "|x", "x|", "nobar"]) expect(decodeCursor(bad)).toBeNull();
    const s = html(createElement(SourcePicker, { channel: "wordpress", sources: FAKE_SOURCES, nextCursor: NEXT_CURSOR }));
    expect(buttons(s).at(-1)).toBe("cursor=2026-12-08T01:00:00.000Z|src-c:다음 원문 더 보기");
    expect(buttons(html(createElement(SourcePicker, { channel: "wordpress", sources: FAKE_SOURCES })))).not.toContain("cursor");
    expect(html(createElement(SourcePicker, { channel: "wordpress", sources: [], nextCursor: NEXT_CURSOR }))).not.toContain("더 보기");
  });

  it("빈 목록·검색 결과 없음 안내", () => {
    expect(html(createElement(SourcePicker, { channel: "threads", sources: [] }))).toContain("아직 저장된 원문이 없습니다. 새 원문으로 시작해 주세요.");
    const q = html(createElement(SourcePicker, { channel: "threads", sources: [], query: "자전거" }));
    expect(q).toContain("&#x27;자전거&#x27; 제목의 원문이 없습니다.");
    expect(q).toContain('value="자전거"');
  });
});

describe("참조 원문 띠와 갱신 확인", () => {
  it("새 버전이 없으면 갱신 단추 없음, 독립 편집 문구는 늘", () => {
    const s = html(createElement(SourceVersionBar, { info: DRAFT_FRESH }));
    expect(s).toContain(">참조 원문 v3</span>");
    expect(s).toContain("이 초안을 고쳐도 공통 원문과 다른 채널 초안은 바뀌지 않습니다.");
    expect(buttons(s)).toEqual([]);
  });

  it("새 버전이 있고 초안 상태면 [최신 원문으로 갱신]", () => {
    const s = html(createElement(SourceVersionBar, { info: DRAFT_STALE }));
    expect(s).toContain(">참조 원문 v2</span>");
    expect(s).toContain("새 원문 버전(v3) 있음");
    expect(buttons(s)).toEqual(["intent=refresh:최신 원문으로 갱신"]);
  });

  it("손으로 고친 초안은 갱신 전 확인이 있다고 미리 알린다", () => {
    expect(html(createElement(SourceVersionBar, { info: DRAFT_STALE_EDITED }))).toContain("손으로 고친 초안이라, 갱신 전에 바뀌는 칸을 한 번 더 보여 드립니다.");
    expect(html(createElement(SourceVersionBar, { info: DRAFT_STALE }))).not.toContain("손으로 고친");
  });

  it("발행된 초안은 새 버전이 있어도 단추 없이 이유만", () => {
    const s = html(createElement(SourceVersionBar, { info: DRAFT_STALE_LOCKED }));
    expect(buttons(s)).toEqual([]);
    expect(s).toContain("새 원문 버전(v3)이 있지만, 이 초안은 &#x27;발행됨&#x27; 상태라 갱신할 수 없습니다.");
  });

  it("보관된 원문: 새 판이 있어도 갱신 단추 없이 보관 이유만(서버는 ARCHIVED로 거절)", () => {
    const s = html(createElement(SourceVersionBar, { info: DRAFT_ARCHIVED }));
    expect(buttons(s)).toEqual([]);
    expect(s).toContain("원문이 보관돼 이 초안은 갱신할 수 없습니다.");
    expect(s).not.toContain("새 원문 버전");
    expect(html(createElement(SourceVersionBar, { info: { ...DRAFT_ARCHIVED, status: "published" } }))).not.toContain("발행됨");
    expect(errorView({ code: "ARCHIVED" }).retry).toBe(false);
  });

  it("덮어쓰기 확인: 바뀌는 칸과 두 단추(브라우저 확인 창 아님)", () => {
    const s = html(createElement(OverwriteConfirm, { fields: ["title", "content_html"], sourceVersion: 4, targetVersion: 9 }));
    expect(s).toContain("손으로 고친 내용이 최신 원문으로 바뀝니다");
    expect(s).toContain("바뀌는 칸: 제목, 본문");
    expect(s).toContain("원문 v4 내용으로");
    expect(buttons(s)).toEqual(["intent=refresh_confirmed:최신 원문으로 바꾸기", "intent=keep:그대로 두기"]);
    // 확인한 원문 판·초안 판 둘 다 보낸다(Codex-test 검토 3번)
    expect(s).toContain('<input type="hidden" name="expected_source_version" value="4"/>');
    expect(s).toContain('<input type="hidden" name="expected_target_version" value="9"/>');
    expect(s).not.toMatch(/confirm\(|window\./);
  });
});

describe("키트 글 연결 띠와 이전 초안", () => {
  it("연결 안 된 키트 글: [공통 원문으로 저장], 키트 글은 바뀌지 않는다고 밝힘", () => {
    const s = html(createElement(KitLinkBar, { channel: "naver_blog", link: KIT_UNLINKED }));
    expect(s).toContain("이 네이버블로그 글은 아직 공통 원문이 아닙니다.");
    expect(s).toContain("이 글은 바뀌지 않습니다.");
    expect(buttons(s)).toEqual(["intent=capture:공통 원문으로 저장"]);
  });

  it("연결된 키트 글: 참조 원문 버전·처음 만든 곳·새 버전, 보관되면 새 버전 안내 대신 보관", () => {
    const s = html(createElement(KitLinkBar, { channel: "threads", link: KIT_LINKED, sourceHref: "/admin/publish/src-a" }));
    expect(s).toContain(">참조 원문 v2</span>");
    expect(s).toContain("이 쓰레드 글에서 처음 만든 원문입니다.");
    expect(s).toContain("원문에 새 버전(v3)이 있습니다.");
    expect(s).toContain('href="/admin/publish/src-a"');
    expect(buttons(s)).toEqual([]);
    const a = html(createElement(KitLinkBar, { channel: "instagram", link: KIT_ARCHIVED }));
    expect(a).toContain("공통 원문에서 만든 인스타 글입니다.");
    expect(a).toContain("원문이 보관돼 새 버전을 받을 수 없습니다.");
    expect(a).not.toContain("새 버전(v3)");
  });

  it("이전 초안: 닫힌 상자, 판마다 되돌리기, 잠긴 초안은 단추 없이 이유", () => {
    const s = html(createElement(RevisionList, { revisions: REVISIONS }));
    expect(s).toMatch(/^<details class="ds-pp-act ds-cs-revs"><summary>이전 초안 2개<\/summary>/);
    expect(s).toContain("<span>12월 10일 21:40 보관</span><span>원문 v3</span>");
    expect(s).toContain("<span>12월 10일 12:05 보관</span></span>");
    expect(buttons(s)).toEqual(["restore_revision=4:이 판으로 되돌리기", "restore_revision=3:이 판으로 되돌리기"]);
    const l = html(createElement(RevisionList, { revisions: REVISIONS, locked: true }));
    expect(buttons(l)).toEqual([]);
    expect(l).toContain("발행 중이거나 끝난 초안은 되돌릴 수 없습니다.");
    expect(html(createElement(RevisionList, { revisions: [] }))).toBe("");
  });
});

describe("사진 보존·변환", () => {
  const imgs = [0, 1, 2].map((i) => ({ path: `sources/k/${i}.jpg`, url: `/fake/${i}.jpg` }));
  const inputs = (s: string) => [...s.matchAll(/<input([^>]*)\/>/g)].map((m) => m[1] ?? "");

  it("여러 장 원문 → 쓰레드: 한 장 또는 '사진 없이'를 직접 고르는 라디오 image_choice(required, 기본 선택 없음)", () => {
    const s = html(createElement(SingleImagePick, { channel: "threads", images: imgs }));
    expect(s).toContain("<legend>쓰레드 글에 쓸 사진 한 장</legend>");
    expect(s).toContain("원문 사진 3장은 그대로 남습니다. 쓰레드 글에는 고른 한 장만 들어갑니다.");
    const radios = inputs(s);
    expect(radios.map((r) => attr(` ${r}`, "value"))).toEqual(["0", "1", "2", "none"]);
    for (const r of radios) {
      expect(r).toContain('type="radio"');
      expect(r).toContain('name="image_choice"');
      expect(r).toContain('required=""');
      expect(r).not.toContain("checked"); // 조용히 첫 장을 고르지 않는다(null이면 서버 IMAGE_CHOICE_REQUIRED)
    }
    expect(s).toContain("<span>2번째 사진</span>");
    expect(s).toContain("사진 없이 쓰기");
    expect(inputs(html(createElement(SingleImagePick, { channel: "threads", images: imgs, selected: 1 }))).map((r) => r.includes('checked=""'))).toEqual([false, true, false, false]);
    expect(inputs(html(createElement(SingleImagePick, { channel: "instagram", images: imgs, selected: "none" }))).map((r) => r.includes('checked=""'))).toEqual([false, false, false, true]);
  });

  it("한 장이어도 그 사진·사진 없이 중 직접 고름, 0장이면 아무것도 그리지 않음", () => {
    expect(inputs(html(createElement(SingleImagePick, { channel: "instagram", images: imgs.slice(0, 1) })))).toHaveLength(2);
    expect(html(createElement(SingleImagePick, { channel: "threads", images: [] }))).toBe("");
  });

  it("네이버블로그 키트 글: 체크 상자 여러 장(최대 10), 고르지 않아도 '골랐음' 표시를 보내 사진 없이와 구분", () => {
    const s = html(createElement(MultiImagePick, { images: imgs, selected: [2] }));
    expect(KIT_IMAGE_MAX).toEqual({ threads: 1, instagram: 1, naver_blog: 10, wordpress: 10 });
    const all = inputs(s);
    expect(all[0]).toContain('name="image_choice_present"');
    const boxes = all.slice(1);
    expect(boxes.map((r) => attr(` ${r}`, "value"))).toEqual(["0", "1", "2"]);
    for (const r of boxes) expect(r).toContain('type="checkbox"');
    expect(boxes.map((r) => r.includes('checked=""'))).toEqual([false, false, true]);
    expect(s).toContain("최대 10장까지");
  });

  it("사진 규칙: 인스타는 원문 순서 그대로 첫 장이 표지(대표 번호로 순서 안 바꿈), 블로그·티스토리는 직접 넣기, 워드프레스는 대표 이미지+나머지 본문 끝", () => {
    expect(Object.keys(IMAGE_RULE.hub).sort()).toEqual(["instagram", "naver_blog", "threads", "tistory", "wordpress"]);
    expect(Object.keys(IMAGE_RULE.kit).sort()).toEqual(["instagram", "naver_blog", "threads", "wordpress"]);
    expect(IMAGE_RULE.hub.instagram).toBe("원문 순서 그대로 최대 10장이 들어가고, 첫 장이 표지가 됩니다.");
    expect(IMAGE_RULE.hub.instagram).not.toContain("대표");
    expect(IMAGE_RULE.hub.naver_blog).toContain("직접 넣어");
    expect(IMAGE_RULE.hub.tistory).toContain("직접 넣어");
    expect(IMAGE_RULE.hub.wordpress).toContain("본문 끝");
    const s = html(createElement(ImageRuleNote, { via: "hub", channel: "instagram", count: 4 }));
    expect(s).toContain("<strong>원문 사진 4장</strong>");
    expect(s).toContain(IMAGE_RULE.hub.instagram);
    expect(s).toContain("원문 사진은 바뀌지 않습니다.");
    expect(html(createElement(ImageRuleNote, { via: "kit", channel: "instagram", count: 2 }))).toContain(IMAGE_RULE.kit.instagram);
    expect(html(createElement(ImageRuleNote, { via: "hub", channel: "threads", count: 0 }))).toBe("");
  });
});

describe("갱신 응답 연결(Backend R3 2절, Codex-test 부품 검수 1번)", () => {
  it("NEEDS_CONFIRM → 바뀌는 칸·두 판 번호 그대로 확인 칸", () => {
    const o = parseRefreshResponse({ ok: false, code: "NEEDS_CONFIRM", message: "x", changed_keys: ["title", "images"], target_version: 9, source_version: 4 });
    expect(o).toEqual({ kind: "confirm", changedKeys: ["title", "images"], targetVersion: 9, sourceVersion: 4 });
    const s = html(createElement(RefreshOutcomeView, { outcome: o }));
    expect(s).toContain("바뀌는 칸: 제목, 사진");
    expect(s).toContain('<input type="hidden" name="expected_source_version" value="4"/>');
    expect(s).toContain('<input type="hidden" name="expected_target_version" value="9"/>');
    expect(buttons(s)).toEqual(["intent=refresh_confirmed:최신 원문으로 바꾸기", "intent=keep:그대로 두기"]);
  });

  it("두 판 번호가 빠진 NEEDS_CONFIRM은 확인 칸을 열지 않는다(확인 없이 덮지 않게)", () => {
    for (const bad of [{ code: "NEEDS_CONFIRM", changed_keys: [], source_version: 4 }, { code: "NEEDS_CONFIRM", target_version: "9", source_version: 4 }, { code: "NEEDS_CONFIRM", target_version: -1, source_version: 4 }]) {
      const o = parseRefreshResponse(bad);
      expect(o.kind).toBe("error");
      expect(buttons(html(createElement(RefreshOutcomeView, { outcome: o })))).not.toContain("intent=refresh_confirmed:최신 원문으로 바꾸기");
    }
  });

  it("성공은 target 안 판 번호, 오류는 고정 코드, 모르는 코드는 UNKNOWN(원래 코드 보존)", () => {
    expect(parseRefreshResponse({ ok: true, target: { version: 10, source_version: 4 }, saved_revision: 2 })).toEqual({ kind: "done", targetVersion: 10, sourceVersion: 4 });
    expect(parseRefreshResponse({ ok: false, code: "ARCHIVED" })).toEqual({ kind: "error", error: { code: "ARCHIVED" } });
    expect(parseRefreshResponse({ ok: false, code: "VERSION_CONFLICT" })).toEqual({ kind: "error", error: { code: "VERSION_CONFLICT" } });
    expect(parseRefreshResponse({ ok: false, code: "NEW_THING" })).toEqual({ kind: "error", error: { code: "UNKNOWN", raw: "NEW_THING" } });
    expect(parseRefreshResponse(null)).toEqual({ kind: "error", error: { code: "UNKNOWN" } });
    expect(toSourceError("IMAGE_SOURCE_UNSUPPORTED", { image_index: 3 })).toEqual({ code: "IMAGE_SOURCE_UNSUPPORTED", imageIndex: 3 });
    expect(html(createElement(RefreshOutcomeView, { outcome: { kind: "done", targetVersion: 10, sourceVersion: 4 } }))).toContain('role="status"');
    expect(html(createElement(SourceErrorNotice, { error: { code: "UNKNOWN", raw: "NEW_THING" } }))).toContain("(코드 NEW_THING)");
  });
});

describe("오류 안내와 저장 키", () => {
  it("다시 시도할 수 있는 오류만 단추, 알림은 role=alert", () => {
    const retry = html(createElement(SourceErrorNotice, { error: { code: "IMAGE_IMPORT_FAILED" } }));
    expect(retry).toContain('role="alert"');
    expect(retry).toContain("ds-notice--error");
    expect(buttons(retry)).toEqual(["intent=retry:다시 시도"]);
    const no = html(createElement(SourceErrorNotice, { error: { code: "IMAGE_SOURCE_UNSUPPORTED", imageIndex: 2 } }));
    expect(buttons(no)).toEqual([]);
    expect(no).toContain("2번째 사진은 옮길 수 없습니다.");
    expect(html(createElement(SourceErrorNotice, { error: { code: "IMAGE_LIMIT" } }))).toContain("ds-notice--warning");
  });

  it("저장 키는 숨은 칸 request_key 하나", () => {
    expect(html(createElement(RequestKeyField, { value: "k-1" }))).toBe('<input type="hidden" name="request_key" value="k-1"/>');
  });
});

describe("부품 범위", () => {
  it("부품은 서버 함수·server action·가짜 자료를 불러오지 않는다", () => {
    for (const f of ["labels.ts", "types.ts", "source-picker.tsx", "source-version-bar.tsx", "source-error.tsx", "kit-link-bar.tsx", "revision-list.tsx", "image-pick.tsx", "parse.ts"]) {
      const src = readFileSync(`src/components/common-source/${f}`, "utf8");
      expect(src).not.toMatch(/@\/server\/|"use server"|supabase|fixtures/);
    }
  });
});

describe("사진 없이 쓰기 초점(Codex-master msg_0e840cf50f4a)", () => {
  it("사진 칸과 같은 고름·초점 표시 규칙", () => {
    const css = readFileSync("src/styles/design.css", "utf8");
    // 정규식 없이 "선택자 {" 뒤 첫 "}"까지를 규칙 본문으로 읽는다
    const rule = (sel: string) => {
      const at = css.indexOf(`\n${sel} {`);
      if (at < 0) return "";
      const open = css.indexOf("{", at);
      return css.slice(open + 1, css.indexOf("}", open)).trim();
    };
    for (const state of ["input:checked + label", "input:focus-visible + label"]) {
      const tile = rule(`.ds-cs-pickimg-list ${state}`);
      expect(tile).not.toBe("");
      expect(rule(`.ds-cs-pickimg-none ${state}`)).toBe(tile);
    }
    expect(rule(".ds-cs-pickimg-none label")).toContain("min-height: 44px");
  });
});
