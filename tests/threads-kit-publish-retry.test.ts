import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isThreadsPublishOutcomeUnknown, publishThreadsPost } from "@/kits/threads/lib/threads/client";

describe("Threads Kit 최종 게시 재시도 정책", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("threads_publish 시간 초과를 불확실 결과로 처리하고 최종 게시 요청은 1회만 보낸다", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/threads")) {
        return new Response(JSON.stringify({ id: "container-1" }), { status: 200 });
      }
      if (url.includes("container-1?")) {
        return new Response(JSON.stringify({ status: "FINISHED" }), { status: 200 });
      }
      if (url.endsWith("/threads_publish")) {
        throw new DOMException("request timed out", "AbortError");
      }
      throw new Error(`unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    let thrown: unknown;
    try {
      await publishThreadsPost({ accessToken: "test-token", threadsUserId: "user-1", text: "test post" });
    } catch (error) {
      thrown = error;
    }

    expect(isThreadsPublishOutcomeUnknown(thrown)).toBe(true);
    expect(calls.filter((url) => url.endsWith("/threads_publish"))).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
