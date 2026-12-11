import { describe, expect, it } from "vitest";
import { failToSourceError, parseImageChoice, parseKitPostForm, parsePickerForm, parseRefreshForm, refreshOutcomeOf } from "@/app/admin/publish/_source/form";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const fd = (pairs: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of pairs) f.append(k, v);
  return f;
};

describe("사진 고르기: 빈 배열(사진 없이)과 null(아직 안 고름) 구분", () => {
  it("쓰레드·인스타 한 장: 값 없음 null, none은 [], 순번은 [n]", () => {
    expect(parseImageChoice(fd([]), "threads", 3)).toEqual({ ok: true, value: null });
    expect(parseImageChoice(fd([["image_choice", "none"]]), "instagram", 3)).toEqual({ ok: true, value: [] });
    expect(parseImageChoice(fd([["image_choice", "2"]]), "threads", 3)).toEqual({ ok: true, value: [2] });
    // 사진이 0장인 원문도 '사진 없이'는 고를 수 있다
    expect(parseImageChoice(fd([["image_choice", "none"]]), "threads", 0)).toEqual({ ok: true, value: [] });
  });
  it("쓰레드·인스타: 범위 밖·숫자 아님·두 값은 거절", () => {
    expect(parseImageChoice(fd([["image_choice", "3"]]), "threads", 3)).toEqual({ ok: false });
    expect(parseImageChoice(fd([["image_choice", "-1"]]), "threads", 3)).toEqual({ ok: false });
    expect(parseImageChoice(fd([["image_choice", "1"], ["image_choice", "2"]]), "instagram", 3)).toEqual({ ok: false });
  });
  it("네이버: 표시 칸 없으면 null, 표시만 있으면 [], 체크는 원문 순서(오름차순)로", () => {
    expect(parseImageChoice(fd([["image_choice", "1"]]), "naver_blog", 5)).toEqual({ ok: true, value: null });
    expect(parseImageChoice(fd([["image_choice_present", "1"]]), "naver_blog", 5)).toEqual({ ok: true, value: [] });
    expect(parseImageChoice(fd([["image_choice_present", "1"], ["image_choice", "4"], ["image_choice", "0"], ["image_choice", "2"]]), "naver_blog", 5)).toEqual({ ok: true, value: [0, 2, 4] });
  });
  it("네이버: 중복·범위 밖·11장은 거절", () => {
    expect(parseImageChoice(fd([["image_choice_present", "1"], ["image_choice", "1"], ["image_choice", "1"]]), "naver_blog", 5)).toEqual({ ok: false });
    expect(parseImageChoice(fd([["image_choice_present", "1"], ["image_choice", "5"]]), "naver_blog", 5)).toEqual({ ok: false });
    const eleven: [string, string][] = Array.from({ length: 11 }, (_, i) => ["image_choice", String(i)]);
    expect(parseImageChoice(fd([["image_choice_present", "1"], ...eleven]), "naver_blog", 20)).toEqual({ ok: false });
  });
});

describe("갱신 결과: 두 판 번호와 확인", () => {
  it("성공은 target의 두 판 번호", () => {
    expect(refreshOutcomeOf({ ok: true, data: { target: { version: 5, source_version: 3 } } })).toEqual({ kind: "done", targetVersion: 5, sourceVersion: 3 });
  });
  it("NEEDS_CONFIRM은 confirm(camelCase)의 바뀌는 칸·두 판 번호로 확인 칸", () => {
    const out = refreshOutcomeOf({ ok: false, code: "NEEDS_CONFIRM", message: "…", confirm: { changedKeys: ["title", "content_html"], targetVersion: 4, sourceVersion: 3 } });
    expect(out).toEqual({ kind: "confirm", changedKeys: ["title", "content_html"], targetVersion: 4, sourceVersion: 3 });
  });
  it("confirm이 없으면 확인 칸을 열지 않고 오류(확인 없이 덮어쓰지 않음)", () => {
    expect(refreshOutcomeOf({ ok: false, code: "NEEDS_CONFIRM", message: "…" })).toEqual({ kind: "error", error: { code: "UNKNOWN", raw: "NEEDS_CONFIRM" } });
  });
  it("DB 코드는 그대로, 이 층의 DENIED는 관리자 전용, FAILED·NOT_CONFIGURED는 코드 남긴 UNKNOWN", () => {
    expect(refreshOutcomeOf({ ok: false, code: "ARCHIVED", message: "" })).toEqual({ kind: "error", error: { code: "ARCHIVED" } });
    expect(failToSourceError({ code: "DENIED" })).toEqual({ code: "ADMIN_ONLY" });
    expect(failToSourceError({ code: "FAILED" })).toEqual({ code: "UNKNOWN", raw: "FAILED" });
    expect(failToSourceError({ code: "NOT_CONFIGURED" })).toEqual({ code: "UNKNOWN", raw: "NOT_CONFIGURED" });
  });
});

describe("양식 해석", () => {
  it("원문 고르기 단추", () => {
    expect(parsePickerForm(fd([["start", "new"]]))).toEqual({ kind: "new" });
    expect(parsePickerForm(fd([["q", " 원더풀 "], ["intent", "search"]]))).toEqual({ kind: "search", query: "원더풀" });
    expect(parsePickerForm(fd([["q", "원더풀"], ["cursor", `2026-12-10T01:00:00Z|${U1}`]]))).toEqual({ kind: "more", query: "원더풀", cursor: { updatedAt: "2026-12-10T01:00:00Z", id: U1 } });
    expect(parsePickerForm(fd([["source_id", U1]]))).toEqual({ kind: "use", sourceId: U1 });
    expect(parsePickerForm(fd([["open_draft", U2]]))).toEqual({ kind: "open", sourceId: U2 });
    expect(parsePickerForm(fd([["source_id", "x"]]))).toEqual({ kind: "invalid" });
    expect(parsePickerForm(fd([["cursor", "2026|x"]]))).toEqual({ kind: "invalid" });
  });
  it("갱신 양식은 두 판 번호가 다 있어야 하고 덮어쓰기 확인은 1일 때만", () => {
    expect(parseRefreshForm(fd([["target_id", U1], ["expected_target_version", "4"], ["expected_source_version", "3"]]))).toEqual({ targetId: U1, expectedTargetVersion: 4, expectedSourceVersion: 3, overwriteConfirmed: false });
    expect(parseRefreshForm(fd([["target_id", U1], ["expected_target_version", "4"], ["expected_source_version", "3"], ["overwrite_confirmed", "1"]]))?.overwriteConfirmed).toBe(true);
    expect(parseRefreshForm(fd([["target_id", U1], ["expected_target_version", "4"]]))).toBeNull();
    expect(parseRefreshForm(fd([["target_id", U1], ["expected_target_version", "0"], ["expected_source_version", "3"]]))).toBeNull();
  });
  it("키트 글 만들기 양식", () => {
    expect(parseKitPostForm(fd([["source_id", U1], ["source_version", "3"], ["channel", "naver_blog"], ["request_key", U2]]))).toEqual({ itemId: U1, version: 3, channel: "naver_blog", requestKey: U2 });
    expect(parseKitPostForm(fd([["source_id", U1], ["source_version", "3"], ["channel", "tistory"], ["request_key", U2]]))).toBeNull();
  });
});
