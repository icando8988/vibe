// 인스타 계정 선택 화면이 콜백의 봉투 쿠키를 여는지(2026-12-05): JSON.parse로 바로 읽으면 늘 실패해 Facebook 연결이 막혔다.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SELECT = readFileSync("src/app/admin/automation/instagram/accounts/select/page.tsx", "utf8");
const CALLBACK = readFileSync("src/app/api/automation/instagram/instagram/callback/route.ts", "utf8");
const ACTIONS = readFileSync("src/server/kit-instagram/lib/actions/accounts.ts", "utf8");
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("인스타 계정 선택 화면 — 봉투 쿠키", () => {
  it("콜백은 쿠키를 봉투로 넣는다(전제)", () => {
    expect(CALLBACK).toContain("sealPendingConnection(user.id, pending)");
    expect(CALLBACK).toContain("response.cookies.set(PENDING_INSTAGRAM_CONNECTION_COOKIE, sealedPending");
  });

  it("선택 화면은 선택 확정과 같은 openPendingConnection(회원 id)으로 연다", () => {
    expect(code(SELECT)).toContain("openPendingConnection(user.id, raw)");
    expect(code(ACTIONS)).toContain("openPendingConnection(user.id, raw)");
    expect(code(SELECT)).toContain("const user = await requireUser();");
  });

  it("쿠키를 JSON.parse로 바로 읽지 않는다", () => {
    expect(code(SELECT)).not.toMatch(/JSON\.parse\(/);
  });

  it("열리지 않으면 설정 화면으로 돌려보낸다", () => {
    expect(code(SELECT)).toMatch(/if \(!pending\) \{\s*redirect\(`\/admin\/automation\/instagram\/settings\?error=connect_failed/);
  });
});
