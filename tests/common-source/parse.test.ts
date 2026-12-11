import { describe, expect, it } from "vitest";
import { draftInfoFromTarget, parseKitLink, parseRevisions, parseSourceList } from "@/components/common-source/parse";

// 모양은 BE-COMMON-SOURCE-IMPL-ON-215D697-R2-F188BB90.diff 함수 반환값을 그대로 옮긴 가짜 자료다.
describe("Backend R3 응답 → 화면 자료", () => {
  it("원문 목록: 허브 초안 상태가 키트 글 연결보다 앞서고, 다음 쪽 커서는 두 값 다 있을 때만", () => {
    const r = parseSourceList({
      ok: true,
      sources: [
        { id: "a", title: "첫 글", version: 3, origin_channel: "threads", image_count: 2, updated_at: "2026-12-10T12:30:00Z",
          targets: [{ platform: "wordpress", status: "queued", source_version: 3, stale: false }, { platform: "threads", status: "published", source_version: 2, stale: true }],
          kit_posts: [{ channel: "threads", kit_post_id: "t1", source_version: 2, stale: true }, { channel: "instagram", kit_post_id: "i1", source_version: 3, stale: false }] },
        { id: "b", title: "모르는 값", version: 1, origin_channel: "zzz", image_count: "x", updated_at: "2026-12-09T00:00:00Z", targets: [{ platform: "naver_blog", status: "weird" }, { platform: "hub", status: "draft" }], kit_posts: [] },
        { id: "", version: 1, updated_at: "x" },
      ],
      next_cursor: { updated_at: "2026-12-09T00:00:00Z", id: "b" },
    });
    expect(r).toEqual({ ok: true, value: {
      sources: [
        { id: "a", title: "첫 글", version: 3, originChannel: "threads", imageCount: 2, updatedAt: "2026-12-10T12:30:00Z", drafts: { threads: "published", instagram: "draft", wordpress: "queued" }, hubDraftChannels: ["wordpress", "threads"] },
        { id: "b", title: "모르는 값", version: 1, originChannel: "hub", imageCount: 0, updatedAt: "2026-12-09T00:00:00Z", drafts: { naver_blog: "unknown" }, hubDraftChannels: ["naver_blog"] },
      ],
      nextCursor: { updatedAt: "2026-12-09T00:00:00Z", id: "b" },
    } });
    expect(parseSourceList({ ok: true, sources: [], next_cursor: null })).toEqual({ ok: true, value: { sources: [], nextCursor: null } });
    expect(parseSourceList({ ok: true, sources: [], next_cursor: { updated_at: "x" } })).toEqual({ ok: true, value: { sources: [], nextCursor: null } });
    expect(parseSourceList({ ok: false, code: "ADMIN_ONLY" })).toEqual({ ok: false, error: { code: "ADMIN_ONLY" } });
  });

  it("키트 연결: 없음·있음·보관, 판 번호가 망가지면 오류", () => {
    expect(parseKitLink({ ok: true, linked: false })).toEqual({ ok: true, value: { linked: false } });
    expect(parseKitLink({ ok: true, linked: true, item_id: "a", title: "첫 글", source_version: 2, latest_version: 3, stale: true, origin: true, archived: true }))
      .toEqual({ ok: true, value: { linked: true, itemId: "a", title: "첫 글", sourceVersion: 2, latestVersion: 3, stale: true, origin: true, archived: true } });
    expect(parseKitLink({ ok: true, linked: true, item_id: "a", source_version: null, latest_version: 3 })).toEqual({ ok: false, error: { code: "UNKNOWN", raw: "BAD_KIT_LINK" } });
    expect(parseKitLink({ ok: false, code: "INVALID_INPUT" })).toEqual({ ok: false, error: { code: "INVALID_INPUT" } });
  });

  it("이전 초안: 큰 판부터, 원문 판 없음은 null, 망가진 줄은 뺀다", () => {
    expect(parseRevisions({ ok: true, revisions: [
      { revision: 3, source_version: null, created_at: "2026-12-10T03:05:00Z" },
      { revision: 4, source_version: 3, created_at: "2026-12-10T12:40:00Z", preview: {} },
      { revision: 0, created_at: "x" },
    ] })).toEqual({ ok: true, value: [
      { revision: 4, sourceVersion: 3, createdAt: "2026-12-10T12:40:00Z" },
      { revision: 3, sourceVersion: null, createdAt: "2026-12-10T03:05:00Z" },
    ] });
    expect(parseRevisions({ ok: false, code: "NOT_FOUND" })).toEqual({ ok: false, error: { code: "NOT_FOUND" } });
  });

  it("초안 → 참조 원문 띠: 보관은 원문 쪽 값, 원문과 잇지 않은 초안은 띠 없음", () => {
    const t = { id: "t", item_id: "a", platform: "wordpress", status: "draft", version: 9, source_version: 2, latest_version: 4, stale: true, edited: true };
    expect(draftInfoFromTarget(t, { title: "첫 글", archived: true })).toEqual({ sourceId: "a", sourceTitle: "첫 글", sourceVersion: 2, latestVersion: 4, stale: true, edited: true, archived: true, status: "draft" });
    expect(draftInfoFromTarget({ ...t, source_version: null }, { title: "", archived: false })).toBeNull();
    expect(draftInfoFromTarget({ ...t, status: "new_state" }, { title: "", archived: false })?.status).toBe("unknown");
  });
});
