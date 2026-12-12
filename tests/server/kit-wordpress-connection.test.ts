import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const fakes = vi.hoisted(() => ({
  getSettings: vi.fn(), readWordpressPassword: vi.fn(),
}));
vi.mock("@/server/publish-hub/service", () => ({ getSettings: fakes.getSettings, publishHubDeps: {} }));
vi.mock("@/server/publish-hub/core", () => ({ readWordpressPassword: fakes.readWordpressPassword }));

import { getWordpressConnectionSummary } from "@/kits/wp/lib/connections";
import { loadWordpressConnection, requireOriginalWordpressSite } from "@/kits/wp/lib/wordpressConnect";
import { publishPost } from "@/kits/wp/lib/publishFlow";

const actor = "00000000-0000-4000-8000-000000000001";

beforeEach(() => vi.resetAllMocks());

describe("워드프레스 키트 연결과 전송 경계", () => {
  it("화면에서 읽은 허브 연결 상태와 전송에 쓸 설정이 같은 출처다", async () => {
    fakes.getSettings.mockResolvedValue({ ok: true, data: {
      wpSiteUrl: "https://wp.example", wpUsername: "operator", wpPasswordSaved: true,
    } });
    fakes.readWordpressPassword.mockResolvedValue("sample-fake-password");
    expect(await getWordpressConnectionSummary(actor)).toEqual({ name: "operator", address: "https://wp.example" });
    expect(fakes.readWordpressPassword).not.toHaveBeenCalled();
    const connection = await loadWordpressConnection(actor);
    expect(connection).toMatchObject({ siteUrl: "https://wp.example", username: "operator" });
    expect(fakes.getSettings).toHaveBeenCalledWith({ actorId: actor });
    expect(() => requireOriginalWordpressSite(connection!, "https://other.example")).toThrow("연결 주소가 바뀌었습니다");
  });

  it("스위치가 꺼져 있으면 글을 잠그거나 외부 요청을 하지 않는다", async () => {
    const query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn(async () => ({ data: { platform: "wordpress", status: "draft" } })),
      update: vi.fn(),
    };
    const admin = { from: vi.fn(() => query), storage: { from: vi.fn() } };
    const fetchImpl = vi.fn();
    const publishOpen = vi.fn(async () => false);
    await expect(publishPost(admin, actor, "draft-1", { mode: "publish" }, { publishOpen, wp: { fetchImpl } })).rejects.toMatchObject({ code: "switch_off" });
    expect(publishOpen).toHaveBeenCalledWith("wordpress");
    expect(query.update).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("이미 보낸 초안을 다시 전송하거나, 다른 요청이 점유한 글을 보내지 않는다", async () => {
    const query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn(async () => ({ data: { platform: "wordpress", status: "draft", remote_id: "20" } })),
    };
    const admin = { from: vi.fn(() => query), storage: { from: vi.fn() } };
    const fetchImpl = vi.fn();
    const deps = { publishOpen: vi.fn(async () => true), wp: { fetchImpl } };
    await expect(publishPost(admin, actor, "draft-1", { mode: "draft" }, deps)).rejects.toMatchObject({ code: "already_sent" });
    query.maybeSingle.mockResolvedValueOnce({ data: { platform: "wordpress", status: "draft", remote_id: "" } });
    query.select.mockReturnValueOnce(query).mockReturnValueOnce(Promise.resolve({ data: [] }));
    await expect(publishPost(admin, actor, "draft-1", { mode: "publish" }, deps)).rejects.toMatchObject({ code: "busy" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
