/**
 * 원문 상세의 '채널 초안과 원문' 칸(draft-sources.tsx). camelCase HubTarget에서 바로 띠를 만들고,
 * 갱신은 초안 version + 원문 latestVersion, 확인 칸은 주소의 두 판 번호 + overwrite_confirmed=1, 되돌리기는 초안 version을 보낸다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { HubTarget } from "@/server/publish-hub/core";

vi.mock("server-only", () => ({}));
vi.mock("@/app/admin/publish/source-actions", () => ({ refreshTargetAction: async () => {}, restoreRevisionAction: async () => {} }));
const { DraftSources, draftInfo, draftSourceQuery } = await import("@/app/admin/publish/_source/draft-sources");

const SRC = "22222222-2222-4222-8222-222222222222";
const T1 = "33333333-3333-4333-8333-333333333333";
const T2 = "55555555-5555-4555-8555-555555555555";
const T3 = "66666666-6666-4666-8666-666666666666";
const target = (o: Partial<HubTarget>): HubTarget => ({
  id: T1, itemId: SRC, platform: "threads", preview: {}, status: "draft", scheduledAt: null, externalUrl: null, externalId: null,
  errorCode: null, errorMessage: null, finalSent: false, resendApprovals: 0, publishedAt: null, version: 3,
  sourceVersion: 4, latestVersion: 6, stale: true, edited: true, ...o,
});
const source = { id: SRC, title: "지구 한 바퀴 첫날", archived: false };
const render = (targets: HubTarget[], query: ReturnType<typeof draftSourceQuery> = null, revisions = {}) =>
  renderToStaticMarkup(createElement(DraftSources, { source, targets, revisions, query }));
const forms = (h: string) => h.match(/<form[\s\S]*?<\/form>/g) ?? [];
const hidden = (f: string) => Object.fromEntries([...f.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"\/>/g)].map((x) => [x[1], x[2]]));

describe("채널 초안과 원문", () => {
  it("띠: 원문 제목·초안이 참조한 판, 새 판이 있으면 갱신 단추, 제출 값은 초안 version과 원문 latestVersion", () => {
    const h = render([target({})]);
    expect(h).toContain("참조 원문 v4");
    expect(h).toContain("지구 한 바퀴 첫날");
    expect(h).toContain("새 원문 버전(v6) 있음");
    expect(h).toContain('value="refresh"');
    const f = forms(h)[0] ?? "";
    expect(hidden(f)).toEqual({ source_id: SRC, target_id: T1, expected_target_version: "3", expected_source_version: "6" });
    expect(f).not.toContain("overwrite_confirmed");
  });

  it("원문과 잇지 않은 초안은 나오지 않고, 하나도 없으면 칸 자체가 없다", () => {
    const h = render([target({}), target({ id: T2, platform: "wordpress", sourceVersion: null, latestVersion: null, stale: false, edited: false })]);
    expect(h).toContain(`id="cs-draft-${T1}"`);
    expect(h).not.toContain(`id="cs-draft-${T2}"`);
    expect(render([target({ sourceVersion: null })])).toBe("");
  });

  it("보관된 원문·발행 중 초안은 갱신 단추 없음, 최신이면 띠만", () => {
    expect(renderToStaticMarkup(createElement(DraftSources, { source: { ...source, archived: true }, targets: [target({})], revisions: {}, query: null }))).not.toContain('value="refresh"');
    expect(render([target({ status: "queued" })])).not.toContain('value="refresh"');
    const fresh = render([target({ sourceVersion: 6, stale: false })]);
    expect(fresh).toContain("참조 원문 v6");
    expect(fresh).not.toContain("새 원문 버전");
  });

  it("확인 칸은 주소에 그 초안 id와 두 판 번호가 있을 때만, 그 초안에만, overwrite_confirmed=1과 확인한 두 판 번호로", () => {
    const query = draftSourceQuery({ cs_target: T1, cs_confirm: "title,body_html", cs_tv: "3", cs_sv: "6" });
    const h = render([target({}), target({ id: T3, platform: "instagram" })], query);
    expect(h.split("손으로 고친 내용이 최신 원문으로 바뀝니다").length - 1).toBe(1);
    const f = forms(h).find((x) => x.includes("refresh_confirmed")) ?? "";
    expect(hidden(f)).toEqual({ source_id: SRC, target_id: T1, overwrite_confirmed: "1", expected_source_version: "6", expected_target_version: "3" });
    expect(f).toContain('value="keep"');
    expect(draftSourceQuery({ cs_target: T1, cs_confirm: "title", cs_tv: "3" })).toBeNull();
    expect(draftSourceQuery({ cs_target: T1, cs_confirm: "title", cs_tv: "0", cs_sv: "6" })).toBeNull();
  });

  it("오류는 그 초안 아래에(대상 없는 오류는 칸 위에), 모르는 코드는 UNKNOWN", () => {
    const h = render([target({}), target({ id: T3, platform: "instagram" })], draftSourceQuery({ cs_target: T3, cs_error: "VERSION_CONFLICT" }));
    expect(h.indexOf('role="alert"')).toBeGreaterThan(h.indexOf(`id="cs-draft-${T3}"`));
    expect(draftSourceQuery({ cs_error: "ADMIN_ONLY" })).toEqual({ targetId: "", confirm: null, error: { code: "ADMIN_ONLY" } });
    expect(draftSourceQuery({ cs_target: T1, cs_error: "UNKNOWN", cs_raw: "NEW_CODE" })?.error).toEqual({ code: "UNKNOWN", raw: "NEW_CODE" });
  });

  it("이전 초안: 되돌리기 양식은 초안 version을 보내고, 잠긴 초안은 되돌리기 단추가 없다", () => {
    const revs = { [T1]: [{ revision: 2, sourceVersion: 4, createdAt: "2026-12-10T12:00:00.000Z" }] };
    const h = render([target({})], null, revs);
    const f = forms(h).find((x) => x.includes("restore_revision")) ?? "";
    expect(hidden(f)).toEqual({ source_id: SRC, target_id: T1, expected_target_version: "3" });
    expect(f).toContain('value="2" name="restore_revision"');
    expect(render([target({ status: "published" })], null, revs)).not.toContain('name="restore_revision"');
  });

  it("draftInfo는 HubTarget 칸을 그대로 옮기고, 원시 DB 해석기를 쓰지 않는다", () => {
    expect(draftInfo(target({ latestVersion: null, stale: false }), source)).toMatchObject({ sourceId: SRC, sourceVersion: 4, latestVersion: 4, stale: false, edited: true, archived: false, status: "draft" });
    expect(draftInfo(target({ status: "weird" }), source)?.status).toBe("unknown");
    const src = readFileSync(join(process.cwd(), "src/app/admin/publish/_source/draft-sources.tsx"), "utf8");
    expect(src).not.toMatch(/import[^;]*draftInfoFromTarget/);
    const page = readFileSync(join(process.cwd(), "src/app/admin/publish/[id]/page.tsx"), "utf8");
    expect(page).toContain("<DraftSources source={{ id: item.id, title: item.title, archived: item.archivedAt !== null }}");
  });
});

describe("오래된 확인 칸 닫기(R2, Codex-test msg_3513ea01ccd9)", () => {
  const q = draftSourceQuery({ cs_target: T1, cs_confirm: "title", cs_tv: "3", cs_sv: "6" });
  const closed = "확인한 뒤 원문이나 이 초안이 바뀌어 확인을 닫았습니다.";
  const view = (t: Partial<HubTarget>, archived = false) =>
    renderToStaticMarkup(createElement(DraftSources, { source: { ...source, archived }, targets: [target(t)], revisions: {}, query: q }));

  it("정상: 같은 초안, 보관 아님, 갱신 가능, 두 판 번호 그대로면 확인 칸과 제출 단추", () => {
    const h = view({});
    expect(h).toContain('value="refresh_confirmed"');
    expect(h).not.toContain(closed);
  });

  it.each([
    ["원문 보관", {}, true],
    ["초안 발행 대기(잠금)", { status: "queued" }, false],
    ["초안 발행됨(잠금)", { status: "published" }, false],
    ["초안 판이 바뀜", { version: 4 }, false],
    ["원문 판이 바뀜", { latestVersion: 7 }, false],
    ["이미 최신(새 판 없음)", { sourceVersion: 6, stale: false }, false],
  ] as const)("%s: 확인 칸을 닫고 지금 상태 안내만(제출 단추 없음)", (_n, t, archived) => {
    const h = view(t as Partial<HubTarget>, archived);
    expect(h).not.toContain('value="refresh_confirmed"');
    expect(h).not.toContain('value="keep"');
    expect(h).not.toContain('name="overwrite_confirmed"');
    expect(h).toContain(closed);
    // 갱신 불가 안내와 바꾸기 단추가 함께 나오지 않는다
    expect(h.includes("갱신할 수 없습니다") && h.includes("최신 원문으로 바꾸기")).toBe(false);
  });

  it("다른 초안의 확인 값은 이 초안 카드에 아무것도 열지 않는다", () => {
    const h = renderToStaticMarkup(createElement(DraftSources, { source, targets: [target({ id: T3, platform: "instagram" })], revisions: {}, query: q }));
    expect(h).not.toContain('value="refresh_confirmed"');
    expect(h).not.toContain(closed);
  });
});
