/**
 * BE-MEMBER-PARTICIPATION: 실거래 스위치(환경 변수), 회원 목록 서버 계약, 회원 API 경로(공통 검사·배선).
 * 경로는 getViewer와 service를 대역으로 바꿔 부른다(DB 없음). DB 함수는 tests/db/participation-member-orders.dbtest.ts.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { listMyParticipations, parseMemberOrders, type ParticipationDeps } from "@/server/participations/core";

vi.mock("server-only", () => ({}));

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const ORDER = "33333333-3333-4333-8333-333333333333";
const CAMPAIGN = "44444444-4444-4444-8444-444444444444";
const SITE = "https://vibe.example";

const viewer = vi.hoisted(() => ({ current: null as unknown }));
const svc = vi.hoisted(() => ({
  applyParticipation: vi.fn(),
  cancelParticipation: vi.fn(),
  reportPayment: vi.fn(),
  listMyParticipations: vi.fn(),
  submitRefundAccount: vi.fn(),
}));
vi.mock("@/lib/auth/viewer", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/viewer")>()),
  getViewer: vi.fn(async () => viewer.current),
}));
vi.mock("@/server/participations/service", () => svc);

const member = (approval = "active") => ({ kind: "member", userId: USER, approval, roles: ["member"] });
const order = { id: ORDER, campaignId: CAMPAIGN, quantity: 1, totalKrw: 18000, orderStatus: "active", paymentStatus: "unpaid", expiresAt: null, version: 1 };

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${SITE}${path}`, {
    method: "POST",
    headers: { origin: SITE, "sec-fetch-site": "same-origin", "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const get = (path: string) => new Request(`${SITE}${path}`, { headers: { "sec-fetch-site": "same-origin" } });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

// 경로 모듈은 무거운 첫 불러오기를 미리(바쁠 때 5초 제한 넘김 방지)
let routes: {
  apply: typeof import("@/app/api/participations/route");
  cancel: typeof import("@/app/api/participations/[id]/cancel/route");
  report: typeof import("@/app/api/participations/[id]/payment-report/route");
  list: typeof import("@/app/api/me/participations/route");
  one: typeof import("@/app/api/me/participations/[id]/route");
  refundAccount: typeof import("@/app/api/participations/[id]/refund-account/route");
};
beforeAll(async () => {
  routes = {
    apply: await import("@/app/api/participations/route"),
    cancel: await import("@/app/api/participations/[id]/cancel/route"),
    report: await import("@/app/api/participations/[id]/payment-report/route"),
    list: await import("@/app/api/me/participations/route"),
    one: await import("@/app/api/me/participations/[id]/route"),
    refundAccount: await import("@/app/api/participations/[id]/refund-account/route"),
  };
}, 60_000);

beforeEach(() => {
  vi.stubEnv("TRANSACTIONS_ENABLED", "on");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", SITE);
  viewer.current = member();
  for (const f of Object.values(svc)) f.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("실거래 스위치(환경 변수 TRANSACTIONS_ENABLED)", () => {
  it("정확히 on일 때만 켜짐, 나머지는 모두 꺼짐", async () => {
    const { transactionsEnabled, getIntegrationStatus } = await import("@/lib/env");
    for (const v of [undefined, "", "true", "1", "ON", " on", "on ", "yes", "off"]) {
      if (v === undefined) vi.stubEnv("TRANSACTIONS_ENABLED", undefined as unknown as string);
      else vi.stubEnv("TRANSACTIONS_ENABLED", v);
      expect(transactionsEnabled(), String(v)).toBe(false);
      expect(getIntegrationStatus().transactionsEnabled).toBe(false);
    }
    vi.stubEnv("TRANSACTIONS_ENABLED", "on");
    expect(transactionsEnabled()).toBe(true);
    expect(getIntegrationStatus().transactionsEnabled).toBe(true);
  });

  it("service 배선은 부를 때마다 다시 읽는다(켜짐 → 꺼짐 바로 반영, 다시 불러오기 없이)", async () => {
    vi.resetModules();
    vi.doUnmock("@/server/participations/service");
    const create = vi.fn(() => null);
    vi.doMock("@/lib/supabase/admin", () => ({ createSupabaseServiceClient: create }));
    const real = await import("@/server/participations/service");
    const input = { userId: USER, campaignId: CAMPAIGN, quantity: 1, idempotencyKey: "k".repeat(20), policyVersion: "v1" };
    vi.stubEnv("TRANSACTIONS_ENABLED", "on");
    expect(await real.applyParticipation(input)).toMatchObject({ code: "NOT_CONFIGURED" }); // 켜짐: 연결을 시도(대역은 null)
    expect(create).toHaveBeenCalledTimes(1);
    vi.stubEnv("TRANSACTIONS_ENABLED", "");
    expect(await real.applyParticipation(input)).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(await real.listMyParticipations({ userId: USER })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(create).toHaveBeenCalledTimes(1);
    vi.doUnmock("@/lib/supabase/admin");
    vi.doMock("@/server/participations/service", () => svc);
  });
});

describe("회원 목록 서버 계약(listMyParticipations)", () => {
  const deps = (data: unknown, enabled = true): ParticipationDeps & { rpc: ReturnType<typeof vi.fn> } => {
    const rpc = vi.fn(async () => ({ data, error: null }));
    return { enabled, getClient: () => ({ rpc }), rpc };
  };
  const okRaw = { ok: true, code: null, message: "신청 목록입니다.", replay: false, order: null, detail: { items: [{ id: ORDER }], count: 1 } };

  it("꺼짐이면 DB를 안 부름, 번호 형식이 틀리면 INVALID_INPUT", async () => {
    const d = deps(okRaw, false);
    expect(await listMyParticipations(d, { userId: USER })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    const e = deps(okRaw);
    expect(await listMyParticipations(e, { userId: "x" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await listMyParticipations(e, { userId: USER, orderId: "nope" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(d.rpc).not.toHaveBeenCalled();
    expect(e.rpc).not.toHaveBeenCalled();
  });

  it("DB 인자: 세션 회원 번호와 주문 번호(없으면 null)", async () => {
    const d = deps(okRaw);
    expect(await listMyParticipations(d, { userId: USER })).toEqual({ ok: true, message: "신청 목록입니다.", items: [{ id: ORDER }] });
    expect(d.rpc).toHaveBeenCalledWith("participation_member_orders", { p_user_id: USER, p_order_id: null });
    await listMyParticipations(d, { userId: USER, orderId: ORDER });
    expect(d.rpc).toHaveBeenLastCalledWith("participation_member_orders", { p_user_id: USER, p_order_id: ORDER });
  });

  it.each([
    ["모양 아님", null],
    ["items 없음", { ...okRaw, detail: {} }],
    ["items 행에 id 없음", { ...okRaw, detail: { items: [{}] } }],
    ["모르는 오류 코드", { ok: false, code: "BOOM", message: "x" }],
  ])("결과 모양이 다르면 NOT_CONFIGURED: %s", (_n, raw) => {
    expect(parseMemberOrders(raw)).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
  });

  it("DB의 FORBIDDEN은 그대로(남의 주문)", () => {
    expect(parseMemberOrders({ ok: false, code: "FORBIDDEN", message: "주문을 찾을 수 없습니다." })).toMatchObject({ code: "FORBIDDEN", status: 403 });
  });
});

describe("같은 사이트 쓰기 검사(isSameSiteWrite)", () => {
  it.each([
    ["같은 출처", { origin: SITE, "sec-fetch-site": "same-origin" }, true],
    ["Sec-Fetch-Site 없음(옛 브라우저)·같은 출처", { origin: SITE }, true],
    ["다른 사이트 출처", { origin: "https://evil.example" }, false],
    ["같은 출처라도 cross-site 표시", { origin: SITE, "sec-fetch-site": "cross-site" }, false],
    ["same-site(하위 도메인)", { origin: SITE, "sec-fetch-site": "same-site" }, false],
    ["Origin 없음", {}, false],
    ["Origin null", { origin: "null" }, false],
  ])("%s", async (_n, headers, expected) => {
    const { isSameSiteWrite } = await import("@/server/participations/member-http");
    const req = new Request(`${SITE}/api/participations`, { method: "POST", headers: headers as Record<string, string> });
    expect(isSameSiteWrite(req, SITE)).toBe(expected);
  });

  it("공식 주소(NEXT_PUBLIC_SITE_URL)와 요청 주소가 달라도 공식 주소 출처는 통과", async () => {
    const { isSameSiteWrite } = await import("@/server/participations/member-http");
    const req = new Request("https://preview-123.vercel.app/api/participations", { method: "POST", headers: { origin: SITE } });
    expect(isSameSiteWrite(req, SITE)).toBe(true);
    expect(isSameSiteWrite(req, "")).toBe(false); // 공식 주소가 비어 있으면 요청 주소 출처만
  });
});

describe("POST /api/participations", () => {
  const body = { campaign_id: CAMPAIGN, quantity: 2, idempotency_key: "key-0000000000000001", policy_version: "2026-12-09.1", user_id: OTHER };

  it("스위치 꺼짐: 503, 로그인 확인·서버 함수 안 부름", async () => {
    vi.stubEnv("TRANSACTIONS_ENABLED", "");
    const res = await routes.apply.POST(post("/api/participations", body));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("86400");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toMatchObject({ ok: false, error: { code: "TRANSACTIONS_DISABLED" } });
    const { getViewer } = await import("@/lib/auth/viewer");
    expect(getViewer).not.toHaveBeenCalled();
    expect(svc.applyParticipation).not.toHaveBeenCalled();
  });

  it("세션 회원 번호만 쓴다(본문 user_id 무시), 새 신청 201", async () => {
    svc.applyParticipation.mockResolvedValue({ ok: true, replay: false, message: "신청했습니다.", order });
    const res = await routes.apply.POST(post("/api/participations", body));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true, replay: false, message: "신청했습니다.", order });
    expect(svc.applyParticipation).toHaveBeenCalledWith({
      userId: USER, campaignId: CAMPAIGN, quantity: 2, idempotencyKey: "key-0000000000000001", policyVersion: "2026-12-09.1",
    });
  });

  it("같은 요청 번호 다시 보냄(replay)은 200", async () => {
    svc.applyParticipation.mockResolvedValue({ ok: true, replay: true, message: "이미 신청했습니다.", order });
    expect((await routes.apply.POST(post("/api/participations", body))).status).toBe(200);
  });

  it("서버 함수 실패는 코드·상태 그대로(예: SOLD_OUT 409), 주문·detail 함께", async () => {
    svc.applyParticipation.mockResolvedValue({ ok: false, code: "SOLD_OUT", status: 409, message: "남은 수량이 부족합니다.", order: null, detail: { remaining: 1 } });
    const res = await routes.apply.POST(post("/api/participations", body));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, error: { code: "SOLD_OUT", message: "남은 수량이 부족합니다." }, order: null, detail: { remaining: 1 } });
  });

  it.each([
    ["다른 사이트 출처", { origin: "https://evil.example" }, 403, "FORBIDDEN"],
    ["Origin 없음", { origin: "" }, 403, "FORBIDDEN"],
    ["JSON 아닌 형식", { "content-type": "text/plain" }, 422, "INVALID_INPUT"],
    ["양식 형식", { "content-type": "application/x-www-form-urlencoded" }, 422, "INVALID_INPUT"],
  ])("%s → %s, 서버 함수 안 부름", async (_n, headers, status, code) => {
    const res = await routes.apply.POST(post("/api/participations", body, headers));
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ error: { code } });
    expect(svc.applyParticipation).not.toHaveBeenCalled();
  });

  it.each([
    ["로그인 안 함", { kind: "anonymous", reason: "not_signed_in" }, 401, "UNAUTHENTICATED"],
    ["인증 미설정", { kind: "anonymous", reason: "auth_not_configured" }, 401, "UNAUTHENTICATED"],
    ["승인 대기", member("pending"), 403, "FORBIDDEN"],
    ["정지", member("suspended"), 403, "FORBIDDEN"],
    ["반려", member("rejected"), 403, "FORBIDDEN"],
  ])("%s → %s", async (_n, v, status, code) => {
    viewer.current = v;
    const res = await routes.apply.POST(post("/api/participations", body));
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ error: { code } });
    expect(svc.applyParticipation).not.toHaveBeenCalled();
  });

  it("운영자 승인 회원(approved)도 신청 가능", async () => {
    viewer.current = member("approved");
    svc.applyParticipation.mockResolvedValue({ ok: true, replay: false, message: "신청했습니다.", order });
    expect((await routes.apply.POST(post("/api/participations", body))).status).toBe(201);
  });

  it.each([
    ["JSON 깨짐", "{"],
    ["배열", "[]"],
    ["4KB 넘음", JSON.stringify({ ...body, pad: "x".repeat(5000) })],
  ])("본문 %s → 422", async (_n, raw) => {
    const res = await routes.apply.POST(post("/api/participations", raw));
    expect(res.status).toBe(422);
    expect(svc.applyParticipation).not.toHaveBeenCalled();
  });

  it("수량 글자·소수는 NaN으로 넘겨 서버가 거절(INVALID_QUANTITY)", async () => {
    svc.applyParticipation.mockResolvedValue({ ok: false, code: "INVALID_QUANTITY", status: 422, message: "x", order: null, detail: null });
    await routes.apply.POST(post("/api/participations", { ...body, quantity: 1.5 }));
    expect(svc.applyParticipation.mock.calls[0]![0].quantity).toBeNaN();
    await routes.apply.POST(post("/api/participations", { ...body, quantity: "3" }));
    expect(svc.applyParticipation.mock.calls[1]![0].quantity).toBe(3);
  });
});

describe("취소·입금 알림 경로", () => {
  it("취소: 경로 번호·version·사유를 넘김, 세션 회원 번호", async () => {
    svc.cancelParticipation.mockResolvedValue({ ok: true, replay: false, message: "취소했습니다.", order });
    const res = await routes.cancel.POST(post(`/api/participations/${ORDER}/cancel`, { expected_version: 3, reason: "일정", user_id: OTHER }), params(ORDER));
    expect(res.status).toBe(200);
    expect(svc.cancelParticipation).toHaveBeenCalledWith({ userId: USER, orderId: ORDER, expectedVersion: 3, reason: "일정" });
  });

  it("취소: 남의 주문 403은 그대로, 다른 사이트 요청은 막음", async () => {
    svc.cancelParticipation.mockResolvedValue({ ok: false, code: "FORBIDDEN", status: 403, message: "주문을 찾을 수 없습니다.", order: null, detail: null });
    expect((await routes.cancel.POST(post(`/api/participations/${ORDER}/cancel`, { expected_version: 1 }), params(ORDER))).status).toBe(403);
    svc.cancelParticipation.mockClear();
    const res = await routes.cancel.POST(post(`/api/participations/${ORDER}/cancel`, { expected_version: 1 }, { origin: "https://evil.example" }), params(ORDER));
    expect(res.status).toBe(403);
    expect(svc.cancelParticipation).not.toHaveBeenCalled();
  });

  it("입금 알림: version·메모를 넘김", async () => {
    svc.reportPayment.mockResolvedValue({ ok: true, replay: false, message: "입금 확인을 요청했습니다.", order });
    const res = await routes.report.POST(post(`/api/participations/${ORDER}/payment-report`, { expected_version: "2", member_note: "홍길동" }), params(ORDER));
    expect(res.status).toBe(200);
    expect(svc.reportPayment).toHaveBeenCalledWith({ userId: USER, orderId: ORDER, expectedVersion: 2, memberNote: "홍길동" });
  });

  it("입금 알림: 스위치 꺼짐 503", async () => {
    vi.stubEnv("TRANSACTIONS_ENABLED", "off");
    expect((await routes.report.POST(post(`/api/participations/${ORDER}/payment-report`, { expected_version: 1 }), params(ORDER))).status).toBe(503);
    expect(svc.reportPayment).not.toHaveBeenCalled();
  });
});

describe("GET /api/me/participations", () => {
  it("목록: 세션 회원 번호로, items, 저장 금지", async () => {
    svc.listMyParticipations.mockResolvedValue({ ok: true, message: "신청 목록입니다.", items: [{ id: ORDER }] });
    const res = await routes.list.GET(get("/api/me/participations"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toEqual({ ok: true, items: [{ id: ORDER }] });
    expect(svc.listMyParticipations).toHaveBeenCalledWith({ userId: USER });
  });

  it("한 건: item, 남의 주문 403", async () => {
    svc.listMyParticipations.mockResolvedValue({ ok: true, message: "신청 목록입니다.", items: [{ id: ORDER }] });
    const res = await routes.one.GET(get(`/api/me/participations/${ORDER}`), params(ORDER));
    expect(await res.json()).toEqual({ ok: true, item: { id: ORDER } });
    expect(svc.listMyParticipations).toHaveBeenCalledWith({ userId: USER, orderId: ORDER });
    svc.listMyParticipations.mockResolvedValue({ ok: false, code: "FORBIDDEN", status: 403, message: "주문을 찾을 수 없습니다.", order: null, detail: null });
    expect((await routes.one.GET(get(`/api/me/participations/${OTHER}`), params(OTHER))).status).toBe(403);
  });

  it("읽기는 출처 검사 없이 로그인만(로그인 안 하면 401), 꺼짐 503", async () => {
    viewer.current = { kind: "anonymous", reason: "not_signed_in" };
    expect((await routes.list.GET(get("/api/me/participations"))).status).toBe(401);
    vi.stubEnv("TRANSACTIONS_ENABLED", "");
    expect((await routes.list.GET(get("/api/me/participations"))).status).toBe(503);
    expect(svc.listMyParticipations).not.toHaveBeenCalled();
  });
});

describe("R2 즉시 끄기 DB 스위치(liveCheck)", () => {
  const okRaw = { ok: true, code: null, message: "신청 목록입니다.", replay: false, order: null, detail: { items: [], count: 0 } };
  const mk = (live: boolean | Error) => {
    const rpc = vi.fn(async (): Promise<{ data: unknown; error: unknown }> => ({ data: okRaw, error: null }));
    const liveCheck = vi.fn(async () => {
      if (live instanceof Error) throw live;
      return live;
    });
    return { deps: { enabled: true, getClient: () => ({ rpc }), liveCheck } as ParticipationDeps, rpc, liveCheck };
  };

  it("DB 스위치 꺼짐: TRANSACTIONS_DISABLED, 본 함수 안 부름", async () => {
    const m = mk(false);
    expect(await listMyParticipations(m.deps, { userId: USER })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(m.rpc).not.toHaveBeenCalled();
    expect(m.liveCheck).toHaveBeenCalledTimes(1);
  });

  it("확인이 실패하면(함수 없음 등) NOT_CONFIGURED로 닫힘", async () => {
    const m = mk(new Error("x"));
    expect(await listMyParticipations(m.deps, { userId: USER })).toMatchObject({ code: "NOT_CONFIGURED" });
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it("켜짐: 본 함수 부름", async () => {
    const m = mk(true);
    expect(await listMyParticipations(m.deps, { userId: USER })).toMatchObject({ ok: true });
    expect(m.rpc).toHaveBeenCalledWith("participation_member_orders", { p_user_id: USER, p_order_id: null });
  });

  it("관리자 설정 함수는 환경 변수·DB 스위치가 꺼져 있어도 부름(DB가 관리자 확인)", async () => {
    const { setLiveSwitch, getLiveSwitch, listBankAccounts } = await import("@/server/participations/admin-core");
    const m = mk(false);
    const deps = { ...m.deps, enabled: false };
    m.rpc.mockResolvedValue({ data: { ok: true, code: null, message: "실거래를 바로 껐습니다.", replay: false, order: null, detail: { live_enabled: false } }, error: null });
    expect(await setLiveSwitch(deps, { actorId: USER, enabled: false, reason: " 사고 " })).toMatchObject({ ok: true, detail: { live_enabled: false } });
    expect(m.rpc).toHaveBeenLastCalledWith("participation_admin_set_live_switch", { p_actor_id: USER, p_enabled: false, p_reason: "사고" });
    await getLiveSwitch(deps, { actorId: USER });
    expect(m.rpc).toHaveBeenLastCalledWith("participation_admin_get_live_switch", { p_actor_id: USER });
    await listBankAccounts(deps, { actorId: USER });
    expect(m.rpc).toHaveBeenLastCalledWith("participation_admin_list_bank_accounts", { p_actor_id: USER });
    expect(m.liveCheck).not.toHaveBeenCalled();
  });

  it("service 배선의 liveCheck: participation_live_enabled 결과가 정확히 true일 때만 켜짐, 오류는 던짐", async () => {
    vi.resetModules();
    vi.doUnmock("@/server/participations/service");
    vi.doMock("@/lib/supabase/admin", () => ({ createSupabaseServiceClient: () => null }));
    const real = await import("@/server/participations/service");
    const check = real.participationDeps.liveCheck!;
    const c = (data: unknown, error: unknown = null) => ({ rpc: vi.fn(async () => ({ data, error })) });
    const t = c(true);
    expect(await check(t)).toBe(true);
    expect(t.rpc).toHaveBeenCalledWith("participation_live_enabled", {});
    for (const v of [false, "true", 1, null, { live: true }]) expect(await check(c(v)), JSON.stringify(v)).toBe(false);
    await expect(check(c(null, { message: "missing" }))).rejects.toThrow();
    vi.doUnmock("@/lib/supabase/admin");
    vi.doMock("@/server/participations/service", () => svc);
  });
});

describe("R2 관리자 설정 입력 검사(saveBankAccount·setCampaignAccount·setLiveSwitch)", () => {
  const ADMIN = "55555555-5555-4555-8555-555555555555";
  const mk = () => {
    const rpc = vi.fn(async () => ({ data: { ok: true, code: null, message: "ok", replay: false, order: null, detail: {} }, error: null }));
    return { deps: { enabled: false, getClient: () => ({ rpc }) } as ParticipationDeps, rpc };
  };
  const base = { actorId: ADMIN, bankName: "가짜은행", accountNumber: "000 1111-2222", holderName: "시험", isDefault: false, active: true, reason: "시험" };

  it("계좌: 빈칸은 빼고 보냄, 인자 이름", async () => {
    const { saveBankAccount } = await import("@/server/participations/admin-core");
    const m = mk();
    await saveBankAccount(m.deps, base);
    expect(m.rpc).toHaveBeenCalledWith("participation_admin_save_bank_account", {
      p_actor_id: ADMIN, p_id: null, p_bank_name: "가짜은행", p_account_number: "0001111-2222", p_holder_name: "시험",
      p_is_default: false, p_active: true, p_reason: "시험",
    });
  });

  it.each([
    ["번호 짧음", { accountNumber: "12345" }],
    ["번호 글자", { accountNumber: "12a-4567" }],
    ["하이픈 두 개", { accountNumber: "123--4567" }],
    ["은행 비어 있음", { bankName: "  " }],
    ["예금주 41자", { holderName: "가".repeat(41) }],
    ["사유 없음", { reason: "" }],
    ["사유 501자", { reason: "x".repeat(501) }],
    ["기본인데 안 씀", { isDefault: true, active: false }],
    ["id 형식", { id: "nope" }],
    ["관리자 번호 형식", { actorId: "x" }],
  ])("계좌 %s → INVALID_INPUT, DB 안 부름", async (_n, patch) => {
    const { saveBankAccount } = await import("@/server/participations/admin-core");
    const m = mk();
    expect(await saveBankAccount(m.deps, { ...base, ...patch })).toMatchObject({ code: "INVALID_INPUT" });
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it("캠페인 계좌: 비면 기본 계좌(null), 형식 검사", async () => {
    const { setCampaignAccount } = await import("@/server/participations/admin-core");
    const m = mk();
    await setCampaignAccount(m.deps, { actorId: ADMIN, campaignId: CAMPAIGN, accountId: null, reason: "기본" });
    expect(m.rpc).toHaveBeenCalledWith("participation_admin_set_campaign_account", { p_actor_id: ADMIN, p_campaign_id: CAMPAIGN, p_account_id: null, p_reason: "기본" });
    expect(await setCampaignAccount(m.deps, { actorId: ADMIN, campaignId: "x", accountId: null, reason: "a" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await setCampaignAccount(m.deps, { actorId: ADMIN, campaignId: CAMPAIGN, accountId: "x", reason: "a" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await setCampaignAccount(m.deps, { actorId: ADMIN, campaignId: CAMPAIGN, accountId: null, reason: " " })).toMatchObject({ code: "INVALID_INPUT" });
    expect(m.rpc).toHaveBeenCalledTimes(1);
  });

  it("스위치: 켜기·끄기 값은 불리언만, 사유 필수", async () => {
    const { setLiveSwitch } = await import("@/server/participations/admin-core");
    const m = mk();
    expect(await setLiveSwitch(m.deps, { actorId: ADMIN, enabled: "true" as unknown as boolean, reason: "a" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await setLiveSwitch(m.deps, { actorId: ADMIN, enabled: true, reason: "" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(m.rpc).not.toHaveBeenCalled();
  });
});

describe("R3 POST /api/participations/:id/refund-account", () => {
  const body = { bank_name: "가짜은행", account_number: "000-1111-2222", holder_name: "시험예금주" };
  const call = (b: unknown = body, h: Record<string, string> = {}) =>
    routes.refundAccount.POST(post(`/api/participations/${ORDER}/refund-account`, b, h), params(ORDER));

  it("세션 회원 번호·주문 번호·세 칸을 넘기고, 응답엔 적은 시각만(계좌 원문 없음)", async () => {
    svc.submitRefundAccount.mockResolvedValue({ ok: true, replay: false, message: "환불 받을 계좌를 받았습니다.", detail: { submitted_at: "2026-12-09T00:00:00Z" } });
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const j = await res.json();
    expect(j).toEqual({ ok: true, message: "환불 받을 계좌를 받았습니다.", submitted_at: "2026-12-09T00:00:00Z" });
    expect(svc.submitRefundAccount).toHaveBeenCalledWith({ userId: USER, orderId: ORDER, bankName: "가짜은행", accountNumber: "000-1111-2222", holderName: "시험예금주" });
  });

  it("다른 사이트·로그인 없음·꺼짐이면 서비스 안 부름, 실패는 코드별 상태", async () => {
    expect((await call(body, { origin: "https://evil.example", "sec-fetch-site": "cross-site" })).status).toBe(403);
    viewer.current = { kind: "anonymous", reason: "not_signed_in" };
    expect((await call()).status).toBe(401);
    viewer.current = member();
    vi.stubEnv("TRANSACTIONS_ENABLED", "");
    expect((await call()).status).toBe(503);
    expect(svc.submitRefundAccount).not.toHaveBeenCalled();
    vi.stubEnv("TRANSACTIONS_ENABLED", "on");
    for (const [code, status] of [["INVALID_TRANSITION", 409], ["CONFLICT", 409], ["INVALID_INPUT", 422], ["FORBIDDEN", 403], ["NOT_CONFIGURED", 503]] as const) {
      svc.submitRefundAccount.mockResolvedValueOnce({ ok: false, code, message: "m" });
      const res = await call();
      expect(res.status, code).toBe(status);
      expect(JSON.stringify(await res.json())).not.toContain("000-1111-2222");
    }
    svc.submitRefundAccount.mockResolvedValueOnce({ ok: false, code: "TRANSACTIONS_DISABLED", message: "m" });
    expect((await call()).status).toBe(503);
  });
});
