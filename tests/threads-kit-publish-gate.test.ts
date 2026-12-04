import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/distribution/connections/crypto", () => ({ loadKeyring: vi.fn() }));
vi.mock("@/server/distribution/blog/service", () => ({ getServiceRpcClient: vi.fn() }));
vi.mock("@/server/distribution/runtime-controls", () => ({ getLiveControls: vi.fn() }));
vi.mock("@/server/distribution/live/threads-runner", () => ({ THREADS_RUNNER_ENV: { enabled: "THREADS_RUNNER_ENABLED" } }));

import { getServiceRpcClient } from "@/server/distribution/blog/service";
import { loadKeyring } from "@/server/distribution/connections/crypto";
import { getLiveControls } from "@/server/distribution/runtime-controls";
import { threadsPublishEnabled } from "@/kits/threads/lib/posts/publish-gate";

const actorId = "00000000-0000-4000-8000-000000000001";

describe("Threads Kit 게시 스위치", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.THREADS_RUNNER_ENABLED = "1";
    vi.mocked(loadKeyring).mockReturnValue({ status: "ok" } as ReturnType<typeof loadKeyring>);
    vi.mocked(getServiceRpcClient).mockReturnValue({} as ReturnType<typeof getServiceRpcClient>);
  });

  it.each([
    ["global off, Threads off", false, false, false],
    ["global off, Threads on", false, true, false],
    ["global on, Threads off", true, false, false],
    ["global on, Threads on", true, true, true],
  ])("%s → 게시 허가 %s", async (_name, globalOn, threadsOn, expected) => {
    vi.mocked(getLiveControls).mockResolvedValue({
      status: "ok",
      data: [
        { scope: "global", liveEnabled: globalOn, version: 1, reason: "test", updatedBy: null, updatedAt: "2026-12-04T00:00:00Z" },
        { scope: "threads", liveEnabled: threadsOn, version: 1, reason: "test", updatedBy: null, updatedAt: "2026-12-04T00:00:00Z" },
      ],
    } as Awaited<ReturnType<typeof getLiveControls>>);

    await expect(threadsPublishEnabled(actorId)).resolves.toBe(expected);
  });

  it("실행기 환경 스위치가 꺼지면 DB 스위치가 켜져도 게시를 막는다", async () => {
    process.env.THREADS_RUNNER_ENABLED = "0";
    await expect(threadsPublishEnabled(actorId)).resolves.toBe(false);
    expect(getLiveControls).not.toHaveBeenCalled();
  });
});
