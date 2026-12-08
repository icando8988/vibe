/**
 * 인스타 키트 이식 — 주인님 결정(2026-12-04) "게시는 다시 보내지 않기".
 * Meta가 media_publish에 "Timeout"을 돌려줘도 다시 보내지 않고(호출 1번) 실패로 남긴다. 컨테이너 만들기는 원본대로 재시도한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/kit-instagram/lib/instagram/publishSwitch", () => ({ assertInstagramPublishOpen: async () => undefined }));

import { publishInstagramCarousel, publishInstagramPost } from "@/server/kit-instagram/lib/instagram/publish";

const BASE = "https://graph.example/v1";
const calls: { method: string; path: string }[] = [];
let mediaTimeoutsLeft = 0;

beforeEach(() => {
  calls.length = 0;
  mediaTimeoutsLeft = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname });
    const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
    if (method === "POST" && url.pathname.endsWith("/media")) {
      if (mediaTimeoutsLeft > 0) {
        mediaTimeoutsLeft--;
        return json(500, { error: { message: "Timeout" } });
      }
      return json(200, { id: `c${calls.length}` });
    }
    if (method === "POST" && url.pathname.endsWith("/media_publish")) return json(500, { error: { message: "Timeout" } });
    if (method === "GET") return json(200, { status_code: "FINISHED", permalink: "https://instagram.example/p/1" });
    return json(404, {});
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const count = (suffix: string) => calls.filter((c) => c.method === "POST" && c.path.endsWith(suffix)).length;
const common = { actorId: "admin-1", graphBase: BASE, accessToken: "t", igUserId: "17841", caption: "글" };

describe("media_publish는 시간 초과여도 다시 보내지 않는다", () => {
  it("피드 1장: 컨테이너 만들기는 Timeout 뒤 재시도해 성공, 게시는 Timeout이면 1번만 보내고 실패", async () => {
    mediaTimeoutsLeft = 1;
    // 재시도 전 대기(1,500ms)는 실제로 기다리지 않고 요청한 시간만 기록한다
    const waits: (number | undefined)[] = [];
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => {
      waits.push(ms);
      queueMicrotask(fn);
      return 0;
    }) as unknown as typeof setTimeout);
    await expect(publishInstagramPost({ ...common, imageUrl: "https://img.example/a.jpg" })).rejects.toMatchObject({ name: "InstagramPublishOutcomeUnknownError" }); // R2: 결과 모름 오류(다시 보내지 않음은 같음)
    expect(count("/media")).toBe(2);
    expect(count("/media_publish")).toBe(1);
    expect(waits).toEqual([1_500]);
  });

  it("캐러셀(카드뉴스) 2장: 게시는 Timeout이면 1번만 보내고 실패", async () => {
    await expect(
      publishInstagramCarousel({ ...common, imageUrls: ["https://img.example/a.jpg", "https://img.example/b.jpg"] }),
    ).rejects.toMatchObject({ name: "InstagramPublishOutcomeUnknownError" }); // R2: 결과 모름 오류(다시 보내지 않음은 같음)
    expect(count("/media")).toBe(3);
    expect(count("/media_publish")).toBe(1);
  });
});
