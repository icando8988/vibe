/**
 * F05 운영 알림 발송기 준비(20261212110000_notification_sender.sql) + 앱 실행부(sender-core)를 실제 DB에 붙인 모의 전송 시험.
 * 실제 메일은 보내지 않는다(전송기는 시험 안 가짜). 합성 주소는 example.test만.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";
import { runNotificationSender, type OutgoingEmail, type SenderDeps, type SenderRpc, type TransportResult } from "@/server/notifications/sender-core";

let db: Db;
const U = {
  ADMIN: "00000000-0000-4000-8000-00000000ad01",
  ADMIN_UNAPPROVED: "00000000-0000-4000-8000-00000000ad02",
  ADMIN_UNCONFIRMED: "00000000-0000-4000-8000-00000000ad03",
  ADMIN2: "00000000-0000-4000-8000-00000000ad04",
  A: "00000000-0000-4000-8000-0000000000a1",
  NOMAIL: "00000000-0000-4000-8000-0000000000a2",
} as const;
type J = Record<string, unknown>;
let ev = 0;

async function rows(sql: string, params: unknown[] = []) {
  return (await run(db, null, null, sql, params)).rows as J[];
}
async function svc(fn: string, params: unknown[]): Promise<unknown> {
  const ph = params.map((_, i) => `$${i + 1}`).join(", ");
  await db.exec("begin");
  try {
    await db.exec("set local role service_role");
    const r = await db.query(`select public.${fn}(${ph}) r`, params);
    await db.exec("commit");
    return (r.rows[0] as J).r;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const claim = (n = 10) => svc("notification_sender_claim", [n]) as Promise<J[]>;
const complete = (id: string, token: string, result: string, provider: string | null = null, err: string | null = null) =>
  svc("notification_sender_complete", [id, token, result, provider, err]) as Promise<J>;
async function enqueue(kind = "member.payment_verified", user: string | null = U.A): Promise<string> {
  const member = kind.startsWith("member.");
  const r = await db.query(
    `insert into public.notification_outbox (event_key, kind, audience, recipient_user_id, payload) values ($1, $2, $3, $4, $5) returning id`,
    [`sender-test:${++ev}`, kind, member ? "member" : "admins", member ? user : null, JSON.stringify({ quantity: 2, total_krw: 33000 })],
  );
  return String((r.rows[0] as J).id);
}
const row = async (id: string) => (await rows("select * from public.notification_outbox where id = $1", [id]))[0]!;
const clearQueue = () => exec(db, "update public.notification_outbox set status = 'cancelled', cancelled_at = now(), cancel_reason = 'test', claim_token = null, claimed_at = null where status in ('pending', 'failed')");
const ageClaims = () => exec(db, "update public.notification_outbox set claimed_at = claimed_at - interval '6 minutes' where claimed_at is not null");
const dueNow = () => exec(db, "update public.notification_outbox set next_attempt_at = now() - interval '1 second' where next_attempt_at is not null");

function serviceClient(): SenderRpc {
  return {
    async rpc(fn, args) {
      const names = Object.keys(args);
      try {
        const data = await svc(fn, names.map((n) => args[n]));
        return { data, error: null };
      } catch (e) {
        return { data: null, error: { message: String(e) } };
      }
    },
  };
}
function deps(transport: (m: OutgoingEmail) => Promise<TransportResult>): SenderDeps {
  return { enabled: true, from: "원더풀 오디세이 <no-reply@send.example.test>", siteUrl: "https://site.example.test", getClient: serviceClient, transport };
}

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email, email_confirmed_at) values
       ('${U.ADMIN}', 'Admin@Example.test', now()), ('${U.ADMIN_UNAPPROVED}', 'ad2@example.test', now()),
       ('${U.ADMIN_UNCONFIRMED}', 'ad3@example.test', null), ('${U.ADMIN2}', 'ad4@example.test', now()), ('${U.A}', 'a@example.test', now()), ('${U.NOMAIL}', 'x@example.test', null);
     update public.profiles set approval_status = 'approved' where id in ('${U.ADMIN}', '${U.ADMIN_UNCONFIRMED}', '${U.ADMIN2}');
     update public.profiles set approval_status = 'active' where id in ('${U.A}', '${U.NOMAIL}');
     insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin'), ('${U.ADMIN_UNAPPROVED}', 'admin'), ('${U.ADMIN_UNCONFIRMED}', 'admin'), ('${U.ADMIN2}', 'admin');`,
  );
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("알림 발송기 DB 함수", () => {
  it("권한: 두 함수는 service_role만, 받는 사람 함수는 아무 역할도 못 씀", async () => {
    for (const role of ["anon", "authenticated", "service_role"]) {
      const exe = async (fn: string) => (await rows("select has_function_privilege($1, $2, 'EXECUTE') v", [role, fn]))[0]!.v;
      expect(await exe("public.notification_sender_claim(integer)"), role).toBe(role === "service_role");
      expect(await exe("public.notification_sender_complete(uuid, uuid, text, text, text)"), role).toBe(role === "service_role");
      expect(await exe("private.notification_recipients(text, uuid)"), role).toBe(false);
    }
    const r = await run(db, "authenticated", U.ADMIN, "select public.notification_sender_claim(5)");
    expect(r.ok).toBe(false);
    await expect(svc("notification_sender_claim", [0])).rejects.toThrow(/INVALID/);
    await expect(svc("notification_sender_claim", [51])).rejects.toThrow(/INVALID/);
  });

  it("가져가기: seq 순, 보낼 때의 확인된 주소(회원 하나, 관리자는 승인·확인된 것만, 소문자), 점유 중에는 다시 안 나옴", async () => {
    await clearQueue();
    const a = await enqueue("member.payment_verified");
    const b = await enqueue("admin.payment_reported");
    const c = await enqueue("member.order_applied", U.NOMAIL);
    const got = await claim(10);
    expect(got.map((x) => x.id)).toEqual([a, b, c]);
    expect(got.map((x) => x.recipients)).toEqual([["a@example.test"], ["ad4@example.test", "admin@example.test"], []]);
    expect(got.every((x) => x.claim_token === got[0]!.claim_token && x.attempts === 0)).toBe(true);
    expect(await claim(10)).toEqual([]);
    // 점유 5분 지나면 다시 가져갈 수 있고 attempts는 그대로(같은 Idempotency-Key)
    await ageClaims();
    const again = await claim(10);
    expect(again.map((x) => [x.id, x.attempts])).toEqual([[a, 0], [b, 0], [c, 0]]);
    expect(again[0]!.claim_token).not.toBe(got[0]!.claim_token);
    // 옛 점유 표시로는 기록 못 함
    expect(await complete(a, got[0]!.claim_token as string, "sent", "re_1")).toEqual({ ok: false, code: "LEASE_LOST" });
  });

  it("결과 기록: sent는 끝남(다시 기록·수정 불가), retry 1분·5분 뒤, 세 번째 실패는 failed, 관리자 다시 보내기는 새 세 번", async () => {
    await clearQueue();
    const id = await enqueue();
    let [x] = await claim(1);
    expect(await complete(id, x!.claim_token as string, "retry", null, "RESEND_503")).toEqual({ ok: true, status: "pending", attempts: 1 });
    let r = await row(id);
    expect([r.last_error, r.claim_token]).toEqual(["RESEND_503", null]);
    expect(new Date(r.next_attempt_at as string).getTime() - Date.now()).toBeGreaterThan(30_000);
    expect(await claim(1)).toEqual([]); // 다음 시도 시각 전
    await dueNow();
    [x] = await claim(1);
    expect(x!.attempts).toBe(1);
    expect(await complete(id, x!.claim_token as string, "retry", null, "RESEND_TIMEOUT")).toMatchObject({ status: "pending", attempts: 2 });
    expect(new Date((await row(id)).next_attempt_at as string).getTime() - Date.now()).toBeGreaterThan(4 * 60_000);
    await dueNow();
    [x] = await claim(1);
    expect(await complete(id, x!.claim_token as string, "retry", null, "RESEND_429")).toEqual({ ok: true, status: "failed", attempts: 3 });
    expect(await claim(1)).toEqual([]);
    // 관리자 다시 보내기(failed → pending) 뒤 새로 세 번
    const rr = (await svc("notification_outbox_admin_retry", [U.ADMIN, id, "발송기 시험"])) as J;
    expect(rr.ok).toBe(true);
    [x] = await claim(1);
    expect(x!.attempts).toBe(3);
    expect(await complete(id, x!.claim_token as string, "retry", null, "RESEND_500")).toMatchObject({ status: "pending", attempts: 4 });
    await dueNow();
    [x] = await claim(1);
    expect(await complete(id, x!.claim_token as string, "sent", "re_abc")).toEqual({ ok: true, status: "sent", attempts: 5 });
    r = await row(id);
    expect([r.status, r.provider_message_id, r.last_error, r.claim_token, r.next_attempt_at]).toEqual(["sent", "re_abc", null, null, null]);
    expect(r.sent_at).not.toBeNull();
    expect(await complete(id, x!.claim_token as string, "sent", "re_abc")).toEqual({ ok: false, code: "LEASE_LOST" });
    await expect(exec(db, `update public.notification_outbox set provider_message_id = 're_x' where id = '${id}'`)).rejects.toThrow(/terminal/);
  });

  it("fail은 바로 failed, release는 횟수를 안 세고 바로 다시 가져갈 수 있음, 틀린 값은 22023", async () => {
    await clearQueue();
    const f = await enqueue();
    const g = await enqueue();
    const [x, y] = await claim(2);
    expect(await complete(f, x!.claim_token as string, "fail", null, "NO_RECIPIENT")).toEqual({ ok: true, status: "failed", attempts: 1 });
    expect(await complete(g, y!.claim_token as string, "release")).toEqual({ ok: true, status: "pending", attempts: 0 });
    expect((await claim(5)).map((z) => [z.id, z.attempts])).toEqual([[g, 0]]);
    await ageClaims();
    const [z] = await claim(1);
    for (const bad of [
      [g, z!.claim_token, "sent", null, null], // 제공자 번호 없음
      [g, z!.claim_token, "retry", null, "a@b.test"], // 오류 코드에 주소 모양
      [g, z!.claim_token, "retry", null, null],
      [g, z!.claim_token, "done", null, null],
    ]) {
      await expect(svc("notification_sender_complete", bad)).rejects.toThrow(/INVALID/);
    }
  });

  it("동시 실행: 두 실행이 함께 가져가도 같은 줄을 두 번 받지 않는다", async () => {
    await clearQueue();
    for (let i = 0; i < 6; i++) await enqueue();
    const a = await claim(4);
    const b = await claim(4);
    expect(a.length).toBe(4);
    expect(b.length).toBe(2);
    expect(new Set([...a, ...b].map((x) => x.id)).size).toBe(6);
  });
});

describe("앱 실행부를 실제 DB에 붙인 모의 전송", () => {
  const capture = () => {
    const sent: OutgoingEmail[] = [];
    const plan = new Map<string, TransportResult[]>(); // 알림 id → 차례대로 돌려줄 결과
    const transport = async (m: OutgoingEmail): Promise<TransportResult> => {
      sent.push(m);
      const q = plan.get(m.idempotencyKey.split("/")[1]!);
      return q && q.length > 0 ? q.shift()! : { kind: "sent", id: `re_${sent.length}` };
    };
    return { sent, plan, transport };
  };

  it("보냄·잠시 문제·거절·받는 사람 없음이 각각 기록되고, 관리자 여럿은 한 명씩 따로(서로 주소 안 보임)", async () => {
    await clearQueue();
    const ok = await enqueue("member.payment_verified");
    const flaky = await enqueue("admin.payment_reported");
    const rejected = await enqueue("member.refund_completed");
    const nobody = await enqueue("member.order_applied", U.NOMAIL);
    const c = capture();
    c.plan.set(flaky, [{ kind: "sent", id: "re_ad4" }, { kind: "retry", code: "RESEND_TIMEOUT" }]); // 한 관리자는 응답 유실
    c.plan.set(rejected, [{ kind: "fail", code: "RESEND_422" }]);
    const r = await runNotificationSender(deps(c.transport));
    expect(r).toMatchObject({ status: "ok", claimed: 4, sent: 1, retry: 1, failed: 2, released: 0, leaseLost: 0 });
    expect(c.sent.map((m) => m.to)).toEqual([["a@example.test"], ["ad4@example.test"], ["admin@example.test"], ["a@example.test"]]);
    expect(c.sent.every((m) => m.to.length === 1)).toBe(true);
    expect(c.sent[0]!.subject).toBe("[원더풀 오디세이] 입금을 확인했어요");
    expect(c.sent[0]!.text).toContain("금액: 33,000원");
    expect(c.sent[1]!.text).toContain("https://site.example.test/admin/participation");
    expect([(await row(ok)).status, (await row(flaky)).status, (await row(rejected)).status, (await row(nobody)).status]).toEqual(["sent", "pending", "failed", "failed"]);
    expect([(await row(rejected)).last_error, (await row(nobody)).last_error]).toEqual(["RESEND_422", "NO_RECIPIENT"]);
    // 다시 보낼 때 두 관리자 모두 같은 키·같은 내용(이미 받은 ad4는 제공자가 키로 걸러냄)
    const firstFlaky = c.sent.slice(1, 3);
    await dueNow();
    const r2 = await runNotificationSender(deps(c.transport));
    expect(r2).toMatchObject({ status: "ok", claimed: 1, sent: 1 });
    expect(c.sent.slice(4)).toEqual(firstFlaky);
  });

  it("응답 유실 뒤 자동 재시도·관리자 다시 보내기 모두 같은 키·같은 요청 내용", async () => {
    await clearQueue();
    const id = await enqueue("member.payment_verified");
    const c = capture();
    const lost: TransportResult[] = [{ kind: "retry", code: "RESEND_TIMEOUT" }, { kind: "retry", code: "RESEND_NETWORK" }, { kind: "retry", code: "RESEND_NO_ID" }];
    c.plan.set(id, [...lost]);
    for (let i = 0; i < 3; i++) {
      await runNotificationSender(deps(c.transport));
      await dueNow();
    }
    expect([(await row(id)).status, (await row(id)).attempts, (await row(id)).last_error]).toEqual(["failed", 3, "RESEND_NO_ID"]);
    expect((await row(id)).first_sent_at).not.toBeNull();
    expect(c.sent.length).toBe(3);
    expect(c.sent[1]).toEqual(c.sent[0]);
    expect(c.sent[2]).toEqual(c.sent[0]);
    // 관리자 다시 보내기(23시간 안) → 같은 세대 = 같은 키·내용
    expect(((await svc("notification_outbox_admin_retry", [U.ADMIN, id, "응답 유실 확인"])) as J).ok).toBe(true);
    const r = await runNotificationSender(deps(c.transport));
    expect(r).toMatchObject({ status: "ok", sent: 1 });
    expect(c.sent[3]).toEqual(c.sent[0]);
    expect((await row(id)).status).toBe("sent");
  });

  it("처음 보낸 지 23시간 넘도록 안 끝나면 자동으로 보내지 않고 IDEMPOTENCY_EXPIRED, 관리자 다시 보내기 뒤 새 세대 키", async () => {
    await clearQueue();
    const id = await enqueue("member.payment_verified");
    const c = capture();
    c.plan.set(id, [{ kind: "retry", code: "RESEND_TIMEOUT" }]);
    await runNotificationSender(deps(c.transport));
    const oldKey = c.sent[0]!.idempotencyKey;
    expect(oldKey).toMatch(new RegExp(`^notification/${id}/g0/`));
    // 키 보관 시간 가까이 흐름(23시간 1분)
    await exec(db, `update public.notification_outbox set first_sent_at = now() - interval '23 hours 1 minute', next_attempt_at = now() - interval '1 second' where id = '${id}'`);
    const r = await runNotificationSender(deps(c.transport));
    expect(r).toMatchObject({ status: "ok", claimed: 0 });
    expect(c.sent.length).toBe(1);
    const x = await row(id);
    expect([x.status, x.last_error, x.send_generation, x.first_sent_at]).toEqual(["failed", "IDEMPOTENCY_EXPIRED", 1, null]);
    expect(x.resend_hold_at).not.toBeNull();
    expect(x.resend_hold_first_sent_at).not.toBeNull();
    // R4: 일반 다시 보내기는 보류 건을 DB에서 거절(오래 열린 화면·직접 호출)
    expect(((await svc("notification_outbox_admin_retry", [U.ADMIN, id, "실수로 누름"])) as J).code).toBe("INVALID_TRANSITION");
    // 그래도 어떤 경로로 pending이 되더라도(옛 판 함수 등) 보류 중이면 발송기가 가져가지 않는다
    await exec(db, `update public.notification_outbox set status = 'pending' where id = '${id}'`);
    expect(await runNotificationSender(deps(c.transport))).toMatchObject({ status: "ok", claimed: 0 });
    expect(c.sent.length).toBe(1);
    // 관리자 확인 경로: 목록에 원인·처음 보낸 시각이 보이고, 확인 문구 없이 다시 보내기는 거절
    const holds = (await svc("notification_outbox_admin_resend_holds", [U.ADMIN])) as J;
    const items = (holds.detail as J).items as J[];
    expect(items.map((h) => [h.id, h.last_error, h.status])).toEqual([[id, "IDEMPOTENCY_EXPIRED", "pending"]]);
    expect(items[0]!.first_sent_at).not.toBeNull();
    expect(((await svc("notification_outbox_admin_resend_holds", [U.A])) as J).code).toBe("FORBIDDEN");
    expect(((await svc("notification_outbox_admin_resolve_hold", [U.ADMIN, id, "resend", "확인", null])) as J).code).toBe("INVALID_INPUT");
    expect(((await svc("notification_outbox_admin_resolve_hold", [U.ADMIN, id, "resend", "확인", "yes"])) as J).code).toBe("INVALID_INPUT");
    expect(((await svc("notification_outbox_admin_resolve_hold", [U.A, id, "resend", "확인", "NOT_DELIVERED_CHECKED"])) as J).code).toBe("FORBIDDEN");
    // 받지 못한 것을 확인한 뒤 다시 보내기 → 새 세대(g1) 키로 의도적 재발송, 감사 기록
    expect(((await svc("notification_outbox_admin_resolve_hold", [U.ADMIN, id, "resend", "회원이 받지 못했다고 확인", "NOT_DELIVERED_CHECKED"])) as J).ok).toBe(true);
    expect((await rows("select count(*)::int n from public.audit_events where action = 'notification.hold_resend' and target_id = $1", [id]))[0]!.n).toBe(1);
    const r2 = await runNotificationSender(deps(c.transport));
    expect(r2).toMatchObject({ status: "ok", sent: 1 });
    expect(c.sent[1]!.idempotencyKey).toMatch(new RegExp(`^notification/${id}/g1/`));
    expect(c.sent[1]!.idempotencyKey.split("/")[3]).toBe(oldKey.split("/")[3]); // 같은 사람
    expect({ ...c.sent[1]!, idempotencyKey: "" }).toEqual({ ...c.sent[0]!, idempotencyKey: "" }); // 내용은 같음
    // 점유 중인 줄은 만료 처리하지 않는다
    const busy = await enqueue();
    await claim(1);
    await exec(db, `update public.notification_outbox set first_sent_at = now() - interval '2 days' where id = '${busy}'`);
    await claim(1);
    expect((await row(busy)).status).toBe("pending");
  });

  it("키·도메인 문제(401·403)면 그 줄과 남은 줄 점유를 풀고 멈춤(횟수 안 셈), 꺼짐이면 DB를 부르지 않음", async () => {
    await clearQueue();
    const ids = [await enqueue(), await enqueue(), await enqueue()];
    let calls = 0;
    const r = await runNotificationSender(deps(async () => { calls += 1; return { kind: "config", code: "RESEND_401" }; }));
    expect(r).toMatchObject({ status: "ok", claimed: 3, sent: 0, released: 3, stoppedOnConfig: true });
    expect(calls).toBe(1);
    for (const id of ids) expect([(await row(id)).status, (await row(id)).attempts, (await row(id)).claim_token]).toEqual(["pending", 0, null]);
    // R3: 요청이 실제로 나간 첫 줄만 처음 보낸 시각이 있고, 요청 없이 점유만 푼 두 줄은 비어 있다(보낸 적 없음으로 구분)
    expect([(await row(ids[0]!)).first_sent_at === null, (await row(ids[1]!)).first_sent_at, (await row(ids[2]!)).first_sent_at]).toEqual([false, null, null]);
    let touched = false;
    const off = await runNotificationSender({ ...deps(async () => ({ kind: "sent", id: "x" })), enabled: false, getClient: () => { touched = true; return null; } });
    expect(off).toEqual({ status: "disabled" });
    expect(touched).toBe(false);
  });
});

describe("R3: 첫 요청 직후 실행이 죽은 경우(msg_49b252c27a07)", () => {
  it("시각 확정 → 요청 → 완료 기록 전 종료 → 키 수명 뒤 재개 = 외부 호출 0건, 관리자 확인 대기", async () => {
    await clearQueue();
    const id = await enqueue("member.payment_verified");
    // 실행부가 하는 순서 그대로: 가져가기 → 시각 확정 → (외부 요청이 나감) → 완료 기록 전에 프로세스 종료
    const [c1] = await claim(1);
    const mark = (await svc("notification_sender_mark_attempt", [id, c1!.claim_token])) as J;
    expect(mark.ok).toBe(true);
    expect((await row(id)).first_sent_at).not.toBeNull();
    // 24시간 뒤 재개(점유도 만료)
    await exec(db, `update public.notification_outbox set first_sent_at = first_sent_at - interval '24 hours', claimed_at = claimed_at - interval '24 hours' where id = '${id}'`);
    let calls = 0;
    const r = await runNotificationSender(deps(async () => { calls += 1; return { kind: "sent", id: "re_dup" }; }));
    expect(r).toMatchObject({ status: "ok", claimed: 0 });
    expect(calls).toBe(0);
    const x = await row(id);
    expect([x.status, x.last_error, x.send_generation]).toEqual(["failed", "IDEMPOTENCY_EXPIRED", 1]);
    expect(x.resend_hold_at).not.toBeNull();
    const holds = ((await svc("notification_outbox_admin_resend_holds", [U.ADMIN])) as J).detail as J;
    expect((holds.items as J[]).map((h) => h.id)).toEqual([id]);
    // 받은 것으로 확인 → 취소, 다시 보내지 않음
    expect(((await svc("notification_outbox_admin_resolve_hold", [U.ADMIN, id, "delivered", "회원이 받았다고 확인", null])) as J).ok).toBe(true);
    expect([(await row(id)).status, (await row(id)).resend_hold_at]).toEqual(["cancelled", null]);
    expect(await runNotificationSender(deps(async () => { calls += 1; return { kind: "sent", id: "x" }; }))).toMatchObject({ claimed: 0 });
    expect(calls).toBe(0);
    expect(((await svc("notification_outbox_admin_resolve_hold", [U.ADMIN, id, "resend", "다시", "NOT_DELIVERED_CHECKED"])) as J).code).toBe("INVALID_TRANSITION");
  });

  it("점유한 실행이 마감 직전에 만료되면 시각 확정에서 막혀 보내지 않음", async () => {
    await clearQueue();
    const id = await enqueue();
    const [c1] = await claim(1);
    await svc("notification_sender_mark_attempt", [id, c1!.claim_token]);
    await exec(db, `update public.notification_outbox set first_sent_at = now() - interval '23 hours 1 minute' where id = '${id}'`);
    expect(await svc("notification_sender_mark_attempt", [id, c1!.claim_token])).toEqual({ ok: false, code: "IDEMPOTENCY_EXPIRED" });
    expect([(await row(id)).status, (await row(id)).send_generation]).toEqual(["failed", 1]);
    expect(await svc("notification_sender_mark_attempt", [id, c1!.claim_token])).toEqual({ ok: false, code: "LEASE_LOST" });
  });

  it("요청 없이 점유만 풀린 알림은 시각이 비어 오래 지나도 정상 발송(같은 세대 g0)", async () => {
    await clearQueue();
    const id = await enqueue();
    const [c1] = await claim(1);
    expect(((await complete(id, c1!.claim_token as string, "release")) as J).ok).toBe(true);
    // 만료 판정은 처음 보낸 시각으로만 한다(만든 시각은 바꿀 수 없고 판정에도 쓰지 않음)
    expect((await row(id)).first_sent_at).toBeNull();
    const keys: string[] = [];
    const r = await runNotificationSender(deps(async (m) => { keys.push(m.idempotencyKey); return { kind: "sent", id: "re_ok" }; }));
    expect(r).toMatchObject({ status: "ok", sent: 1 });
    expect(keys[0]).toMatch(new RegExp(`^notification/${id}/g0/`));
  });

  it("시각 확정 함수 권한: service_role만, 토큰 다르면 LEASE_LOST", async () => {
    await clearQueue();
    const id = await enqueue();
    await claim(1);
    expect(await svc("notification_sender_mark_attempt", [id, "00000000-0000-4000-8000-000000000999"])).toEqual({ ok: false, code: "LEASE_LOST" });
    expect((await row(id)).first_sent_at).toBeNull();
    for (const role of ["anon", "authenticated"]) {
      const got = await rows(`select has_function_privilege('${role}', 'public.notification_sender_mark_attempt(uuid, uuid)', 'execute') a,
        has_function_privilege('${role}', 'public.notification_outbox_admin_resolve_hold(uuid, uuid, text, text, text)', 'execute') b,
        has_function_privilege('${role}', 'public.notification_outbox_admin_resend_holds(uuid)', 'execute') c`);
      expect(got[0]).toEqual({ a: false, b: false, c: false });
    }
  });
});

describe("R4: 보류 건은 일반 다시 보내기·취소를 DB가 거절(msg_aae16c4a0996)", () => {
  // 첫 요청 뒤 완료 기록 없이 24시간 → 가져가기 때 보류(failed, IDEMPOTENCY_EXPIRED)
  const makeHeld = async () => {
    const id = await enqueue();
    const [c1] = await claim(1);
    await svc("notification_sender_mark_attempt", [id, c1!.claim_token]);
    await exec(db, `update public.notification_outbox set first_sent_at = first_sent_at - interval '24 hours', claimed_at = claimed_at - interval '24 hours' where id = '${id}'`);
    await claim(1);
    return id;
  };
  const snap = async (id: string) => {
    const x = await row(id);
    const audit = await rows("select count(*)::int n from public.audit_events where target_type = 'notification' and target_id = $1", [id]);
    return { status: x.status, attempts: x.attempts, last_error: x.last_error, gen: x.send_generation, hold: x.resend_hold_at !== null, cancelled_at: x.cancelled_at, audit: audit[0]!.n };
  };

  it("보류 failed·보류 pending 모두 다시 보내기·취소 거절, 상태·시도·감사 그대로", async () => {
    await clearQueue();
    const held = await makeHeld();
    for (const status of ["failed", "pending"]) {
      if (status === "pending") await exec(db, `update public.notification_outbox set status = 'pending' where id = '${held}'`);
      const before = await snap(held);
      expect([before.status, before.hold, before.last_error]).toEqual([status, true, "IDEMPOTENCY_EXPIRED"]);
      for (const fn of ["notification_outbox_admin_retry", "notification_outbox_admin_cancel"]) {
        const r = (await svc(fn, [U.ADMIN, held, "오래 열린 화면에서 누름"])) as J;
        expect([r.ok, r.code, r.replay, r.message]).toEqual([false, "INVALID_TRANSITION", false, "전송 확인이 필요한 알림입니다. 전송 확인 필요 목록에서 처리해 주세요."]);
        expect(r.detail).toEqual({ id: held, status, resend_hold: true });
        expect(await snap(held)).toEqual(before);
      }
    }
    // 회원 계정은 보류 여부를 알려 주지 않고 FORBIDDEN
    expect(((await svc("notification_outbox_admin_retry", [U.A, held, "x"])) as J).code).toBe("FORBIDDEN");
    // 해제는 전용 함수만: 받지 못함 확인 → 보류 풀림, 그 뒤에는 일반 동작 다시 가능
    expect(((await svc("notification_outbox_admin_resolve_hold", [U.ADMIN, held, "resend", "받지 못함 확인", "NOT_DELIVERED_CHECKED"])) as J).ok).toBe(true);
    expect(((await svc("notification_outbox_admin_cancel", [U.ADMIN, held, "보내지 않기로 함"])) as J).ok).toBe(true);
  });

  it("일반 실패 알림은 그대로 다시 보내기·취소된다(보류 칸 null)", async () => {
    await clearQueue();
    const a = await enqueue();
    const b = await enqueue();
    const toks = await claim(2);
    for (const t of toks) await complete(t.id as string, t.claim_token as string, "fail", null, "RESEND_422");
    expect([(await row(a)).status, (await row(b)).status, (await row(a)).resend_hold_at]).toEqual(["failed", "failed", null]);
    const r = (await svc("notification_outbox_admin_retry", [U.ADMIN, a, "주소 고친 뒤 다시"])) as J;
    expect([r.ok, (r.detail as J).status, (r.detail as J).retry_count]).toEqual([true, "pending", 1]);
    expect(((await svc("notification_outbox_admin_retry", [U.ADMIN, a, "또"])) as J).replay).toBe(true);
    expect(((await svc("notification_outbox_admin_cancel", [U.ADMIN, b, "필요 없음"])) as J).ok).toBe(true);
    expect([(await row(a)).status, (await row(b)).status]).toEqual(["pending", "cancelled"]);
    expect((await rows("select count(*)::int n from public.audit_events where target_type = 'notification' and target_id in ($1, $2)", [a, b]))[0]!.n).toBe(2);
  });

  it("일반 목록 각 행에 서버가 판정한 보류 칸, counts.resend_hold", async () => {
    await clearQueue();
    const held = await makeHeld();
    const plain = await enqueue();
    const list = ((await svc("notification_outbox_admin_list", [U.ADMIN, null, 100])) as J).detail as J;
    const items = list.items as J[];
    const h = items.find((x) => x.id === held)!;
    const p = items.find((x) => x.id === plain)!;
    expect(h.resend_hold_at).not.toBeNull();
    expect(h.resend_hold_first_sent_at).not.toBeNull();
    expect([p.resend_hold_at, p.resend_hold_first_sent_at]).toEqual([null, null]);
    expect("resend_hold_at" in p && "resend_hold_first_sent_at" in p).toBe(true);
    expect(list.counts).toMatchObject({ pending: 1, failed: 1, resend_hold: 1 }); // 보낸·취소 수는 앞 시험 줄이 남아 있어 보지 않음
    // 받음 확인으로 풀리면 개수에서 빠짐
    await svc("notification_outbox_admin_resolve_hold", [U.ADMIN, held, "delivered", "받음 확인", null]);
    const after = ((await svc("notification_outbox_admin_list", [U.ADMIN, "failed", 100])) as J).detail as J;
    expect(((after.counts as J).resend_hold)).toBe(0);
    expect((after.items as J[]).length).toBe(0);
  });

  it("세 함수 권한은 service_role만 그대로", async () => {
    for (const role of ["anon", "authenticated"]) {
      const got = await rows(`select has_function_privilege('${role}', 'public.notification_outbox_admin_list(uuid, text, integer)', 'execute') a,
        has_function_privilege('${role}', 'public.notification_outbox_admin_cancel(uuid, uuid, text)', 'execute') b,
        has_function_privilege('${role}', 'public.notification_outbox_admin_retry(uuid, uuid, text)', 'execute') c`);
      expect(got[0]).toEqual({ a: false, b: false, c: false });
    }
    const svcRole = await rows(`select has_function_privilege('service_role', 'public.notification_outbox_admin_retry(uuid, uuid, text)', 'execute') a`);
    expect(svcRole[0]).toEqual({ a: true });
  });
});
