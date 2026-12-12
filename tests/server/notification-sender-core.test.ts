/**
 * F05 알림 발송기 순수 로직(sender-core) — 모의 fetch로만. 실제 Resend 호출·키 없음.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NOTIFICATION_KINDS } from "@/lib/domain/notification-kinds";
import {
  buildNotificationEmail,
  classifyResendResponse,
  idempotencyKeyOf,
  parseClaimed,
  resendTransport,
  runNotificationSender,
  validFrom,
  type ClaimedNotification,
  type OutgoingEmail,
  type TransportResult,
  type SenderDeps,
} from "@/server/notifications/sender-core";

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const ID = "11111111-1111-4111-8111-111111111111";
const TOKEN = "22222222-2222-4222-8222-222222222222";
const ORDER = "33333333-3333-4333-8333-333333333333";
const raw = (o: Record<string, unknown> = {}) => ({
  id: ID, kind: "member.payment_verified", audience: "member", order_id: ORDER, campaign_id: null,
  payload: { quantity: 2, total_krw: 33000 }, attempts: 0, send_generation: 0, claim_token: TOKEN, recipients: ["a@example.test"], ...o,
});
const MAIL: OutgoingEmail = { from: "원더풀 오디세이 <no-reply@send.example.test>", to: ["a@example.test"], subject: "s", text: "t", idempotencyKey: `notification/${ID}/g0/x` };

describe("설정·입력 검사", () => {
  it("발신 주소 형식", () => {
    expect(validFrom("원더풀 오디세이 <no-reply@send.wonderfulodyssey.com>")).toBe(true);
    expect(validFrom("no-reply@send.wonderfulodyssey.com")).toBe(true);
    for (const v of [null, "", "원더풀", "<>", "a b <x@y.z", "x@y.z\r\nBcc: z@q.r", "이름 <x@y.z> 덧붙임"]) expect(validFrom(v), String(v)).toBe(false);
  });

  it("DB 줄 해석: 모양이 틀리면 null(종류·id·점유·주소·시도 수)", () => {
    expect(parseClaimed(raw())).toMatchObject({ id: ID, kind: "member.payment_verified", orderId: ORDER, recipients: ["a@example.test"], attempts: 0 });
    for (const bad of [null, [], raw({ id: "x" }), raw({ kind: "member.unknown" }), raw({ claim_token: null }), raw({ attempts: -1 }),
      raw({ attempts: 1.5 }), raw({ send_generation: null }), raw({ send_generation: -1 }), raw({ recipients: ["not-mail"] }), raw({ recipients: "a@example.test" }), raw({ payload: [] }), raw({ audience: "all" })]) {
      expect(parseClaimed(bad)).toBeNull();
    }
    expect(parseClaimed(raw({ recipients: [] }))!.recipients).toEqual([]);
  });

  it("메일 글: 종류 이름이 제목, 수량·금액·링크만, 모든 종류가 만들어짐", () => {
    const n = parseClaimed(raw())!;
    const m = buildNotificationEmail(n, "https://site.example.test/");
    expect(m.subject).toBe("[원더풀 오디세이] 입금을 확인했어요");
    expect(m.text).toContain("수량: 2권");
    expect(m.text).toContain("금액: 33,000원");
    expect(m.text).toContain(`https://site.example.test/me/participations/${ORDER}`);
    const admin = buildNotificationEmail({ ...n, kind: "admin.payment_reported", audience: "admins", payload: {} }, "https://site.example.test");
    expect(admin.text).toContain("https://site.example.test/admin/participation");
    expect(admin.text).not.toContain("금액");
    for (const kind of Object.keys(NOTIFICATION_KINDS) as ClaimedNotification["kind"][]) {
      const audience = NOTIFICATION_KINDS[kind].audience;
      expect(buildNotificationEmail({ ...n, kind, audience }, "https://s.example.test").subject).toContain(NOTIFICATION_KINDS[kind].label);
    }
    // 키: 시도 횟수 없음, 세대·주소 해시(대소문자 무관)만. 글은 같은 알림이면 늘 같다.
    const k = idempotencyKeyOf({ id: ID, sendGeneration: 0 }, "a@example.test");
    expect(k).toMatch(new RegExp(`^notification/${ID}/g0/[0-9a-f]{16}$`));
    expect(idempotencyKeyOf({ id: ID, sendGeneration: 0 }, "A@Example.TEST")).toBe(k);
    expect(idempotencyKeyOf({ id: ID, sendGeneration: 1 }, "a@example.test")).not.toBe(k);
    expect(idempotencyKeyOf({ id: ID, sendGeneration: 0 }, "b@example.test")).not.toBe(k);
    expect(buildNotificationEmail({ ...n, attempts: 7 }, "https://site.example.test")).toEqual(buildNotificationEmail(n, "https://site.example.test"));
  });
});

describe("Resend 전송기(모의 fetch)", () => {
  it("응답 나누기: 2xx+id 보냄, 401·403 설정, 409·429·5xx 다시, 그 밖 4xx 실패", () => {
    expect(classifyResendResponse(200, { id: "re_1" })).toEqual({ kind: "sent", id: "re_1" });
    expect(classifyResendResponse(200, {})).toEqual({ kind: "retry", code: "RESEND_NO_ID" });
    expect(classifyResendResponse(401, null)).toEqual({ kind: "config", code: "RESEND_401" });
    expect(classifyResendResponse(403, null)).toEqual({ kind: "config", code: "RESEND_403" });
    for (const s of [409, 429, 500, 503]) expect(classifyResendResponse(s, null).kind).toBe("retry");
    expect(classifyResendResponse(409, { name: "concurrent_idempotent_requests" })).toEqual({ kind: "retry", code: "RESEND_409" });
    expect(classifyResendResponse(409, { name: "invalid_idempotent_request" })).toEqual({ kind: "fail", code: "RESEND_IDEMPOTENCY_MISMATCH" });
    for (const s of [400, 404, 422]) expect(classifyResendResponse(s, null)).toEqual({ kind: "fail", code: `RESEND_${s}` });
  });

  it("요청 모양: POST api.resend.com/emails, Bearer 키, Idempotency-Key, 본문은 from·to·subject·text만", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ id: "re_9" }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await resendTransport("re_test_key", fake)(MAIL)).toEqual({ kind: "sent", id: "re_9" });
    const h = seen[0]!.init.headers as Record<string, string>;
    expect([seen[0]!.url, seen[0]!.init.method, h.Authorization, h["Idempotency-Key"]]).toEqual(["https://api.resend.com/emails", "POST", "Bearer re_test_key", MAIL.idempotencyKey]);
    expect(JSON.parse(seen[0]!.init.body as string)).toEqual({ from: MAIL.from, to: MAIL.to, subject: "s", text: "t" });
  });

  it("연결 실패·시간 초과·본문 깨짐", async () => {
    const throwing = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    expect(await resendTransport("k", throwing)(MAIL)).toEqual({ kind: "retry", code: "RESEND_NETWORK" });
    const hang = ((_u: string, init: RequestInit) => new Promise((_, rej) => init.signal!.addEventListener("abort", () => rej(init.signal!.reason)))) as unknown as typeof fetch;
    expect(await resendTransport("k", hang, 20)(MAIL)).toEqual({ kind: "retry", code: "RESEND_TIMEOUT" });
    const broken = (async () => new Response("<html>", { status: 502 })) as unknown as typeof fetch;
    expect(await resendTransport("k", broken)(MAIL)).toEqual({ kind: "retry", code: "RESEND_502" });
  });
});

describe("실행부(가짜 DB)", () => {
  const base = (over: Partial<SenderDeps> = {}): SenderDeps => ({
    enabled: true, from: MAIL.from, siteUrl: "https://site.example.test", transport: async () => ({ kind: "sent", id: "re_1" }),
    getClient: () => ({ rpc: async () => ({ data: [], error: null }) }), ...over,
  });

  it("꺼짐·설정 없음은 DB를 부르지 않는다", async () => {
    let touched = 0;
    const getClient = () => { touched += 1; return null; };
    expect(await runNotificationSender(base({ enabled: false, getClient }))).toEqual({ status: "disabled" });
    expect(await runNotificationSender(base({ from: null, getClient }))).toEqual({ status: "not_configured" });
    expect(await runNotificationSender(base({ from: "이상한값", getClient }))).toEqual({ status: "not_configured" });
    expect(await runNotificationSender(base({ siteUrl: "http://site.example.test", getClient }))).toEqual({ status: "not_configured" });
    expect(await runNotificationSender(base({ transport: null, getClient }))).toEqual({ status: "not_configured" });
    expect(touched).toBe(0);
    expect(await runNotificationSender(base({ getClient }))).toEqual({ status: "not_configured" });
    expect(touched).toBe(1);
  });

  it("가져가기 실패·기록 실패는 error, 개수 범위 밖은 error", async () => {
    expect(await runNotificationSender(base({ getClient: () => ({ rpc: async () => ({ data: null, error: { code: "x" } }) }) }))).toEqual({ status: "error" });
    const rpc = async (fn: string) => (fn === "notification_sender_claim" ? { data: [raw()], error: null } : { data: null, error: { code: "x" } });
    expect(await runNotificationSender(base({ getClient: () => ({ rpc }) }))).toEqual({ status: "error" });
    expect(await runNotificationSender(base(), { max: 51 })).toEqual({ status: "error" });
  });

  it("관리자 여럿: 한 명씩 따로(to 한 명), 키는 사람마다 다르고, 하나라도 잠시 문제면 retry·하나라도 거절이면 fail", async () => {
    const two = raw({ kind: "admin.payment_reported", audience: "admins", order_id: null, recipients: ["a@example.test", "b@example.test"] });
    const calls: OutgoingEmail[] = [];
    const recorded: unknown[] = [];
    const rpc = async (fn: string, args: Record<string, unknown>) => {
      if (fn === "notification_sender_claim") return { data: [two], error: null };
      recorded.push(args.p_result);
      return { data: { ok: true, status: args.p_result === "sent" ? "sent" : args.p_result === "fail" ? "failed" : "pending" }, error: null };
    };
    const plan: TransportResult[] = [{ kind: "sent", id: "re_a" }, { kind: "retry", code: "RESEND_TIMEOUT" }];
    const r = await runNotificationSender(base({ getClient: () => ({ rpc }), transport: async (m) => { calls.push(m); return plan[calls.length - 1] ?? { kind: "sent", id: "x" }; } }));
    expect(r).toMatchObject({ status: "ok", retry: 1 });
    expect(calls.map((m) => m.to)).toEqual([["a@example.test"], ["b@example.test"]]);
    expect(new Set(calls.map((m) => m.idempotencyKey)).size).toBe(2);
    expect(calls[0]!.text).toBe(calls[1]!.text);
    plan.splice(0, 2, { kind: "fail", code: "RESEND_422" }, { kind: "retry", code: "RESEND_503" });
    calls.length = 0;
    await runNotificationSender(base({ getClient: () => ({ rpc }), transport: async (m) => { calls.push(m); return plan[calls.length - 1]!; } }));
    expect(recorded.at(-1)).toBe("fail");
  });

  it("시간 예산을 넘으면 남은 알림은 보내지 않고 점유만 푼다", async () => {
    const ids = ["11111111-1111-4111-8111-11111111111a", "11111111-1111-4111-8111-11111111111b", "11111111-1111-4111-8111-11111111111c"];
    const results: [string, unknown][] = [];
    const rpc = async (fn: string, args: Record<string, unknown>) => {
      if (fn === "notification_sender_claim") return { data: ids.map((id) => raw({ id })), error: null };
      if (fn === "notification_sender_mark_attempt") return { data: { ok: true }, error: null };
      results.push([args.p_id as string, args.p_result]);
      return { data: { ok: true, status: args.p_result === "sent" ? "sent" : "pending" }, error: null };
    };
    let t = 0;
    let sends = 0;
    const r = await runNotificationSender(base({ getClient: () => ({ rpc }), now: () => t, transport: async () => { sends += 1; t += 70_000; return { kind: "sent", id: "re" }; } }));
    expect(r).toMatchObject({ status: "ok", claimed: 3, sent: 2, released: 1, stoppedOnBudget: true });
    expect(sends).toBe(2);
    expect(results).toEqual([[ids[0], "sent"], [ids[1], "sent"], [ids[2], "release"]]);
  });

  it("R3: 첫 요청 전에 시각 확정을 먼저 부르고, 그 기록이 실패·만료·점유 잃음이면 외부 요청 0건", async () => {
    const order: string[] = [];
    let sends = 0;
    const transport = async () => { order.push("send"); sends += 1; return { kind: "sent", id: "re" } as TransportResult; };
    const mk = (mark: { data: unknown; error: unknown }) => async (fn: string) => {
      order.push(fn);
      if (fn === "notification_sender_claim") return { data: [raw()], error: null };
      if (fn === "notification_sender_mark_attempt") return mark;
      return { data: { ok: true, status: "sent" }, error: null };
    };
    expect(await runNotificationSender(base({ transport, getClient: () => ({ rpc: mk({ data: { ok: true }, error: null }) }) }))).toMatchObject({ sent: 1 });
    expect(order).toEqual(["notification_sender_claim", "notification_sender_mark_attempt", "send", "notification_sender_complete"]);
    sends = 0;
    expect(await runNotificationSender(base({ transport, getClient: () => ({ rpc: mk({ data: null, error: { code: "XX000" } }) }) }))).toEqual({ status: "error" });
    expect(await runNotificationSender(base({ transport, getClient: () => ({ rpc: mk({ data: { ok: true }, error: { code: "57014" } }) }) }))).toEqual({ status: "error" });
    expect(await runNotificationSender(base({ transport, getClient: () => ({ rpc: mk({ data: { ok: false, code: "IDEMPOTENCY_EXPIRED" }, error: null }) }) }))).toMatchObject({ status: "ok", failed: 1, sent: 0 });
    expect(await runNotificationSender(base({ transport, getClient: () => ({ rpc: mk({ data: { ok: false, code: "LEASE_LOST" }, error: null }) }) }))).toMatchObject({ status: "ok", leaseLost: 1, sent: 0 });
    expect(sends).toBe(0);
  });

  it("점유를 잃은 줄은 leaseLost로 센다", async () => {
    const rpc = async (fn: string) => (fn === "notification_sender_claim" ? { data: [raw()], error: null } : { data: { ok: false, code: "LEASE_LOST" }, error: null });
    expect(await runNotificationSender(base({ getClient: () => ({ rpc }) }))).toMatchObject({ status: "ok", claimed: 1, sent: 0, leaseLost: 1 });
  });
});

describe("배선 원문", () => {
  it("순수 로직은 server-only·환경 변수 없음, 배선은 server-only·스위치 둘 다, 경로는 CRON_SECRET", () => {
    const core = read("src/server/notifications/sender-core.ts");
    expect(core).not.toMatch(/^import "server-only"/m);
    expect(core).not.toContain("process.env");
    const svc = read("src/server/notifications/sender-service.ts");
    expect(svc).toMatch(/^import "server-only";/m);
    expect(svc).toContain('process.env.NOTIFICATION_SENDING === "on" && transactionsEnabled()');
    const route = read("src/app/api/notifications/send/route.ts");
    expect(route).toContain('isCronAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)');
    expect(read("vercel.json")).not.toContain("/api/notifications/send"); // 예약 등록은 켜기 승인 뒤
  });
});
