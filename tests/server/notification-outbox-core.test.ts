/**
 * F05 운영 알림 대기열 서버 계약(BE-F05-NOTIFICATION-OUTBOX). 실제 Supabase·네트워크·발송 없음.
 * DB 동작은 tests/db/notification-outbox.dbtest.ts가 PGlite로 확인한다.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { DOMAIN_ERROR_CODES } from "@/lib/domain/errors";
import { NOTIFICATION_KINDS, NOTIFICATION_SENDING_ENABLED } from "@/lib/domain/notification-kinds";
import { cancelOutboxItem, listOutbox } from "@/server/notifications/outbox-core";
import type { ParticipationDeps, RpcLike } from "@/server/participations/core";

const MIGRATION = readFileSync("supabase/migrations/20261209160000_participation_notification_outbox.sql", "utf8");
const ACTOR = "00000000-0000-4000-8000-00000000ad01";
const ITEM = "00000000-0000-4000-8000-0000000000e1";

function fakeDeps(data: unknown = { ok: true, code: null, message: "", replay: false, order: null, detail: { items: [] } }, enabled = true) {
  const rpc = vi.fn(async () => ({ data, error: null }));
  const getClient = vi.fn((): RpcLike => ({ rpc }));
  const deps: ParticipationDeps = { enabled, getClient };
  return { deps, rpc, getClient };
}

describe("스위치", () => {
  it("실제 발송 스위치는 false 고정", () => {
    expect(NOTIFICATION_SENDING_ENABLED).toBe(false);
  });

  it("실거래 스위치가 꺼져 있으면 TRANSACTIONS_DISABLED, DB 연결을 만들지 않는다", async () => {
    const { deps, getClient } = fakeDeps(undefined, false);
    expect(await listOutbox(deps, { actorId: ACTOR })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(await cancelOutboxItem(deps, { actorId: ACTOR, id: ITEM, reason: "x" })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(getClient).not.toHaveBeenCalled();
  });

  it("outbox-service.ts는 상수 스위치를 쓰고 서비스 연결을 만들지 않는다", async () => {
    vi.resetModules();
    vi.doMock("server-only", () => ({}));
    const create = vi.fn(() => null);
    vi.doMock("@/lib/supabase/admin", () => ({ createSupabaseServiceClient: create }));
    const svc = await import("@/server/notifications/outbox-service");
    expect(await svc.listOutbox({ actorId: ACTOR })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(await svc.cancelOutboxItem({ actorId: ACTOR, id: ITEM, reason: "x" })).toMatchObject({ code: "TRANSACTIONS_DISABLED" });
    expect(create).not.toHaveBeenCalled();
    vi.doUnmock("server-only");
    vi.doUnmock("@/lib/supabase/admin");
  });
});

describe("입력 검사와 호출 인자", () => {
  it("목록: 기본값 pending·100, 전체(null), 잘못된 상태·개수는 DB 전에 거절", async () => {
    const { deps, rpc } = fakeDeps();
    await listOutbox(deps, { actorId: ACTOR });
    expect(rpc).toHaveBeenLastCalledWith("notification_outbox_admin_list", { p_actor_id: ACTOR, p_status: "pending", p_limit: 100 });
    await listOutbox(deps, { actorId: ACTOR, status: null, limit: 500 });
    expect(rpc).toHaveBeenLastCalledWith("notification_outbox_admin_list", { p_actor_id: ACTOR, p_status: null, p_limit: 500 });
    rpc.mockClear();
    expect(await listOutbox(deps, { actorId: "x" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await listOutbox(deps, { actorId: ACTOR, status: "nope" as never })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await listOutbox(deps, { actorId: ACTOR, limit: 0 })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await listOutbox(deps, { actorId: ACTOR, limit: 501 })).toMatchObject({ code: "INVALID_INPUT" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("취소: 사유 다듬어 넘김, 빈 사유·501자·번호 형식은 거절", async () => {
    const { deps, rpc } = fakeDeps();
    await cancelOutboxItem(deps, { actorId: ACTOR, id: ITEM, reason: " 중복 " });
    expect(rpc).toHaveBeenLastCalledWith("notification_outbox_admin_cancel", { p_actor_id: ACTOR, p_id: ITEM, p_reason: "중복" });
    rpc.mockClear();
    expect(await cancelOutboxItem(deps, { actorId: ACTOR, id: ITEM, reason: " " })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await cancelOutboxItem(deps, { actorId: ACTOR, id: ITEM, reason: "가".repeat(501) })).toMatchObject({ code: "INVALID_INPUT" });
    expect(await cancelOutboxItem(deps, { actorId: ACTOR, id: "x", reason: "a" })).toMatchObject({ code: "INVALID_INPUT" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("DB 결과 모양이 틀리면 NOT_CONFIGURED", async () => {
    const { deps } = fakeDeps({ nope: true });
    expect(await listOutbox(deps, { actorId: ACTOR })).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
  });
});

describe("SQL과 TS 계약 맞춤", () => {
  it("migration의 종류 목록(마지막으로 넓힌 판)이 NOTIFICATION_KINDS와 같고, 회원·관리자 구분도 같다", () => {
    const block = MIGRATION.match(/kind text not null check \(kind in \(([\s\S]*?)\)\)/);
    expect(block).not.toBeNull();
    // 뒤 migration(R2 20261209200000, R3 20261209210000 …)이 목록을 넓힌다. 마지막으로 넓힌 판이 옛 목록을 모두 포함해야 한다.
    const RE = /add constraint notification_outbox_kind_check check \(kind in \(([\s\S]*?)\)\)/;
    const lastFile = readdirSync("supabase/migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .filter((f) => RE.test(readFileSync(`supabase/migrations/${f}`, "utf8")))
      .at(-1);
    expect(lastFile).toBe("20261209210000_participation_member_r3.sql");
    const widened = readFileSync(`supabase/migrations/${lastFile}`, "utf8").match(RE);
    expect(widened).not.toBeNull();
    const oldKinds = [...block![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    const kinds = [...widened![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    for (const k of oldKinds) expect(kinds, k).toContain(k);
    expect(kinds).toEqual(Object.keys(NOTIFICATION_KINDS).sort());
    for (const [kind, v] of Object.entries(NOTIFICATION_KINDS)) {
      expect(v.audience, kind).toBe(kind.startsWith("member.") ? "member" : "admins");
    }
  });

  it("오류 코드는 모두 DOMAIN_ERROR_CODES 안, 발송 함수(sent로 바꾸는 함수)는 없다", () => {
    const codes = [...MIGRATION.matchAll(/participation_result\('([A-Z_]+)'/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(3);
    for (const c of new Set(codes)) expect(DOMAIN_ERROR_CODES as readonly string[], c).toContain(c);
    const code = MIGRATION.split("\n")
      .map((l) => l.replace(/--.*$/, ""))
      .join("\n");
    expect(code).not.toMatch(/status\s*=\s*'sent'\s*,/);
    expect(code).not.toMatch(/net\.http|pg_net|smtp/i);
  });
});
