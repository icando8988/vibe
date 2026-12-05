/**
 * FE-REVISION-MEDIA-038 — 채널 초안 페이지 배선: 서버 렌더 문자열(브라우저 실측 아님).
 * 12-06 주인님 지시로 Instagram 채널(이미지 1장 선택)을 뺐다. 블로그·Threads가 기존 첨부를 hidden preserveMedia로 그대로 보존하는지와
 * instagram 주소가 저장 폼 없이 잘못된 채널 안내만 보이는지를 본다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaAssetDto } from "@/server/distribution/media/service";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }), usePathname: () => "/admin/distribution/contents" }));
vi.mock("@/components/distribution-console/guard", () => ({ denyUnlessDistributionAdmin: async () => null }));
const state: { detail: unknown; media: unknown } = { detail: null, media: null };
const mediaLoads = vi.fn();
vi.mock("@/server/distribution/content-page", () => ({ isWriteConfigured: () => true, loadContentDetail: async () => state.detail }));
vi.mock("@/app/admin/distribution/media/load", () => ({
  loadMediaList: async () => {
    mediaLoads();
    return state.media;
  },
}));
vi.mock("@/app/admin/distribution/contents/actions", () => ({ appendDraftRevisionAction: async () => ({}), createChannelDraftAction: async () => ({}) }));
// 쓰레드 지금 발행(T2): 환경 값과 상관없이 실제 게시 상태·서버 동작을 부르지 않는다.
vi.mock("@/server/distribution/automation/threads/publish-service", () => ({ getThreadsPublishState: async () => ({ status: "error" }) }));
vi.mock("@/app/admin/automation/threads/publish-actions", () => ({ publishThreadsNowAction: async () => undefined }));

const Page = (await import("@/app/admin/distribution/contents/[contentId]/channels/[channel]/page")).default;

const CID = "0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f";
const DID = "1e1e1e1e-1e1e-4e1e-8e1e-1e1e1e1e1e1e";
const VID = "2d2d2d2d-2d2d-4d2d-8d2d-2d2d2d2d2d2d";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VA = "11111111-1111-4111-8111-111111111111";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const VB = "22222222-2222-4222-8222-222222222222";

const asset = (id: string, variantId: string, o: Partial<MediaAssetDto> = {}): MediaAssetDto => ({
  id, status: "ready", source: "own_creation", sourceNote: null, originalFormat: "png", originalByteSize: 1, originalWidth: 1200, originalHeight: 1000,
  failureCode: null, rightsState: "unreviewed", allowedChannels: null, rightsValidUntil: null, archivedAt: null, rowVersion: 2,
  variant: { id: variantId, kind: "feed_jpeg", byteSize: 300_000, width: 1200, height: 1000, sha256: "d".repeat(64) },
  ...o,
});
type Media = Array<{ asset_id: string; variant_id: string | null; alt_text: string | null }>;
function detailWith(channel: "instagram" | "threads" | "blog", media: Media) {
  const version = { id: VID, versionNo: 3, title: "제목", body: "원문", targetPath: null, contentHash: "h", changeSummary: null, createdAt: "2026-11-17T00:00:00Z" };
  return {
    status: "ok",
    data: {
      id: CID, archived: false, currentVersionNo: 3, current: version, versions: [version], contentApproval: { state: "none" },
      drafts: {
        [channel]: {
          id: DID, channel, archived: false, currentRevisionNo: 2, basedOnLatest: true, approval: { state: "none" },
          revision: { id: "r", revisionNo: 2, contentVersionId: VID, body: "캡션 본문", linkUrl: null, revisionHash: "x", createdAt: "2026-11-17T00:00:00Z", utm: { utm_source: "ig" }, targetConnectionId: null, targetExternalAccountId: null, media },
        },
      },
    },
  };
}
async function render(channel: string) {
  const el = (await Page({ params: Promise.resolve({ contentId: CID, channel }), searchParams: Promise.resolve({}) })) as ReactElement;
  return renderToStaticMarkup(el);
}
const decode = (v: string) => v.replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
function hiddenAll(out: string, name: string): string[] {
  return [...out.matchAll(new RegExp(`<input type="hidden" name="${name}" value="([^"]*)"`, "g"))].map((m) => decode(m[1]!));
}

beforeEach(() => {
  mediaLoads.mockClear();
  state.media = { view: { state: "ok", assets: [asset(A, VA), asset(B, VB, { rightsState: "approved", allowedChannels: ["blog"] })] }, assets: null };
});

describe("Instagram 채널 삭제(주인님 12-06)", () => {
  it("instagram 주소는 잘못된 채널 안내만: 저장 폼·preserveMedia·이미지 선택 없음, 미디어 목록도 읽지 않음", async () => {
    state.detail = detailWith("instagram", [{ asset_id: A, variant_id: VA, alt_text: null }]);
    const out = await render("instagram");
    expect(out).not.toContain("초안 저장");
    expect(out).not.toContain('name="preserveMedia"');
    expect(out).not.toContain("이미지(단일)");
    expect(mediaLoads).not.toHaveBeenCalled();
  });
});

describe("다른 채널 회귀", () => {
  for (const ch of ["threads", "blog"] as const) {
    it(`${ch}: 셀렉터 없음, 기존 preserveMedia hidden 그대로 1개, 미디어 목록 읽지 않음`, async () => {
      const media = [{ asset_id: A, variant_id: VA, alt_text: null }];
      state.detail = detailWith(ch, media);
      const out = await render(ch);
      expect(out).not.toContain("이미지(단일)");
      const pm = hiddenAll(out, "preserveMedia");
      expect(pm).toHaveLength(1);
      expect(JSON.parse(pm[0]!)).toEqual(media);
      expect(hiddenAll(out, "preserveUtm")).toEqual([JSON.stringify({ utm_source: "ig" })]);
      expect(mediaLoads).not.toHaveBeenCalled();
    });
  }
});

describe("입력 보존·초기화 정책(정적)", () => {
  it("ActionForm은 제출 후 폼을 자동 초기화하지 않고(실패 시 입력 유지), 채널 초안은 첨부를 hidden preserveMedia로 그대로 보존", () => {
    const af = readFileSync(join(process.cwd(), "src", "components", "distribution-console", "action-form.tsx"), "utf8");
    expect(af).toContain("onSubmit={onSubmit}");
    expect(af).not.toMatch(/<form[^>]*\saction=\{/);
    const page = readFileSync(join(process.cwd(), "src", "app", "admin", "distribution", "contents", "[contentId]", "channels", "[channel]", "page.tsx"), "utf8");
    expect(page).not.toContain("RevisionMediaSelector");
    expect(page).toContain('<input type="hidden" name="preserveMedia" value={JSON.stringify(draft.revision?.media ?? [])} />');
  });
});
