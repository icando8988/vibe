/**
 * 키트 공용 키 읽기 순서(12-12): 내 계정 키 → 없으면 공용 키. 계정별 키 종류가 아니거나 회원 번호가 없으면 공용 키만.
 * 쓰레드·인스타·카드뉴스·블로그 키트가 모두 readKeyForOwner를 거친다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({ rpc: vi.fn(), operator: vi.fn() }));
vi.mock("@/server/distribution/actor", () => ({ requireDistributionActor: vi.fn() }));
vi.mock("@/server/distribution/blog/service", () => ({ getServiceRpcClient: () => ({ rpc: m.rpc }) }));
vi.mock("@/server/distribution/connections/crypto", async (orig) => ({
  ...(await orig<typeof import("@/server/distribution/connections/crypto")>()),
  loadKeyring: () => ({ status: "ok", keyring: { current: 1, keys: new Map() } }),
}));
vi.mock("@/server/distribution/api-keys/service", () => ({
  readOperatorApiKey: m.operator,
  API_KEY_PROVIDERS: ["openai_api_key", "gemini_api_key", "cronjob_org_api_key", "strava_client_id", "threads_app_id", "threads_app_secret", "facebook_app_id", "facebook_app_secret", "instagram_unified_config_id"],
}));

import { readKeyForOwner } from "@/server/member-channels/service";
import { readKitKey } from "@/server/kit-instagram/lib/operatorKeys";

const OWNER = "00000000-0000-4000-8000-0000000000a1";

beforeEach(() => {
  vi.clearAllMocks();
  m.rpc.mockResolvedValue({ data: null, error: null }); // 내 계정 키 없음
  m.operator.mockResolvedValue("op-key");
});

describe("readKeyForOwner", () => {
  it("계정별 키 종류는 그 회원의 내 계정 키를 먼저 찾고, 없으면 공용 키", async () => {
    await expect(readKeyForOwner(OWNER, "openai_api_key")).resolves.toBe("op-key");
    expect(m.rpc).toHaveBeenCalledWith("member_api_key_read", { p_owner_id: OWNER, p_provider: "openai_api_key" });
    expect(m.operator).toHaveBeenCalledWith("openai_api_key");
  });

  it("내 계정 키 읽기가 실패해도(표 적용 전 등) 공용 키로 이어 간다", async () => {
    m.rpc.mockResolvedValue({ data: null, error: { message: "function does not exist" } });
    await expect(readKeyForOwner(OWNER, "gemini_api_key")).resolves.toBe("op-key");
  });

  it("공용 전용 키(cron-job.org)는 내 계정 저장소를 묻지 않는다", async () => {
    await expect(readKeyForOwner(OWNER, "cronjob_org_api_key")).resolves.toBe("op-key");
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it("Meta·Threads 앱 자격 키는 공용 OAuth와 같은 값을 쓰도록 공용 키만", async () => {
    for (const p of ["threads_app_id", "threads_app_secret", "facebook_app_id", "facebook_app_secret", "instagram_unified_config_id"] as const) {
      await expect(readKeyForOwner(OWNER, p)).resolves.toBe("op-key");
    }
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it("회원 번호가 없으면 공용 키만", async () => {
    await expect(readKeyForOwner(null, "openai_api_key")).resolves.toBe("op-key");
    expect(m.rpc).not.toHaveBeenCalled();
  });
});

describe("인스타 키트 readKitKey", () => {
  it("회원 번호를 넘기면 그 회원 키를 먼저 찾는다(키트 이름 → 사이트 이름)", async () => {
    await readKitKey("openai", OWNER);
    expect(m.rpc).toHaveBeenCalledWith("member_api_key_read", { p_owner_id: OWNER, p_provider: "openai_api_key" });
  });
});
