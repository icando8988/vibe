/**
 * 구글 연결 시작 경로: 별칭 주소로 들어오면 쿠키를 만들기 전에 대표 주소로 옮긴다(콜백이 대표 주소로 오므로).
 * Codex-test 12-12 재현(별칭에서 시작 → 대표 주소 콜백 state 실패) 보완.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const fakes = vi.hoisted(() => ({ check: vi.fn(), app: vi.fn() }));
vi.mock("@/kits/wp/lib/access", () => ({ checkProgramAccessApi: fakes.check }));
vi.mock("@/kits/wp/lib/googleConnect", () => ({
  SITE_ORIGIN: "https://www.wonderfulodyssey.com",
  OAUTH_COOKIE: "wba_google_oauth",
  GOOGLE_OAUTH_BASE: "/api/automation/wp/oauth/google",
  CONNECT_PAGE: "/admin/automation/wp/connect",
  getGoogleApp: fakes.app,
  authorizeUrl: (id: string, state: string) => `https://accounts.google.com/o/oauth2/v2/auth?client_id=${id}&state=${state}`,
}));

import { GET } from "@/app/api/automation/wp/oauth/google/start/route";

beforeEach(() => {
  vi.resetAllMocks();
  fakes.check.mockResolvedValue({ allowed: true, user: { id: "00000000-0000-4000-8000-000000000001" } });
  fakes.app.mockResolvedValue({ clientId: "123-abc.apps.googleusercontent.com", clientSecret: "x" });
});

describe("구글 연결 시작", () => {
  it("별칭 주소로 들어오면 쿠키 없이 같은 경로의 대표 주소로 옮긴다", async () => {
    const res = await GET(new Request("https://vibe-ten-nu.vercel.app/api/automation/wp/oauth/google/start"));
    expect(res.headers.get("location")).toBe("https://www.wonderfulodyssey.com/api/automation/wp/oauth/google/start");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(fakes.check).not.toHaveBeenCalled();
  });

  it("대표 주소에서는 상태 쿠키를 만들고 구글 동의 화면으로 보낸다", async () => {
    const res = await GET(new Request("https://www.wonderfulodyssey.com/api/automation/wp/oauth/google/start"));
    expect(res.headers.get("location")).toMatch(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?client_id=/);
    expect(res.headers.get("set-cookie")).toMatch(/^wba_google_oauth=[0-9a-f]{48}\.00000000-0000-4000-8000-000000000001; Path=\/api\/automation\/wp\/oauth\/google;/);
  });

  it("구글 앱 키가 없으면 연결 화면으로 돌려보낸다(쿠키 없음)", async () => {
    fakes.app.mockResolvedValue(null);
    const res = await GET(new Request("https://www.wonderfulodyssey.com/api/automation/wp/oauth/google/start"));
    expect(res.headers.get("location")).toBe("https://www.wonderfulodyssey.com/admin/automation/wp/connect?google_error=no_app");
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});
