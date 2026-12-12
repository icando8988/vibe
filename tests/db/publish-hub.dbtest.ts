/**
 * 발행 허브 H1 (20261209220000_publish_hub.sql)
 * 원문·발행 줄·발행 누름(한꺼번에)·발행기 임대·마지막 요청 1회(재시도 0)·임대 끊김·사람 확인·설정·스위치 scope·키 provider·권한·멈춤 조건·운영 준비물 왕복.
 * 비밀값 없음(키 봉투는 형식만 맞춘 가짜).
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { emptyDb, freshDb, migrationFiles, run, exec, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MIG_NAME = "20261209220000_publish_hub.sql";
const MIG = readFileSync(join(ROOT, "supabase", "migrations", MIG_NAME), "utf8");
const ops = (n: string) => readFileSync(join(ROOT, "supabase", "operations", "publish-hub", n), "utf8");
const U = {
  ADMIN: "00000000-0000-4000-8000-0000000000a7",
  MEMBER: "00000000-0000-4000-8000-0000000000b7",
} as const;
const W = "hub-worker:1";
type R = Record<string, unknown> & { ok: boolean; code?: string; message?: string };

let db: Db;
async function svc(fn: string, params: unknown[]): Promise<R> {
  const ph = params.map((_, i) => `$${i + 1}`).join(", ");
  await db.exec("begin");
  try {
    await db.exec("set local role service_role");
    const r = await db.query(`select public.${fn}(${ph}) r`, params);
    await db.exec("commit");
    return r.rows[0]!.r as R;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const one = async (sql: string, params: unknown[] = []) => (await run(db, null, null, sql, params)).rows[0] ?? {};
const owner = (sql: string, params: unknown[] = []) => run(db, null, null, sql, params);
const target = (r: R) => r.target as Record<string, unknown>;
const item = (r: R) => r.item as Record<string, unknown>;

async function newItem(title = "원더풀 1일차", images: unknown[] = [{ path: "hub/a.jpg", alt: "출발" }]): Promise<Record<string, unknown>> {
  const r = await svc("publish_hub_save_item", [U.ADMIN, null, null, title, "<p>본문</p>", "", ["여행"], JSON.stringify(images), null, null]);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return item(r);
}
async function newTarget(itemId: string, platform: string, preview: unknown = { text: "글", image: null }) {
  const r = await svc("publish_hub_save_target", [U.ADMIN, itemId, platform, JSON.stringify(preview), null]);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return target(r);
}

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${U.ADMIN}', now()), ('${U.MEMBER}', now());
     update public.profiles set approval_status = 'approved' where id = '${U.ADMIN}';
     update public.profiles set approval_status = 'active' where id = '${U.MEMBER}';
     insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin');`,
  );
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("원문", () => {
  it("만들기·고치기(판 번호)·태그 정리·입력 검사·관리자만", async () => {
    const r = await svc("publish_hub_save_item", [U.ADMIN, null, null, "  제목  ", "<p>가</p>", " 소개 ", ["#여행", "여행", " 달리기 ", ""], "[]", null, "https://wonderfulodyssey.com/a"]);
    expect(r.ok).toBe(true);
    expect(item(r)).toMatchObject({ title: "제목", summary: "소개", tags: ["여행", "달리기"], version: 1, link_url: "https://wonderfulodyssey.com/a" });
    const id = item(r).id as string;
    const up = await svc("publish_hub_save_item", [U.ADMIN, id, 1, "새 제목", "<p>나</p>", "", [], "[]", null, null]);
    expect(item(up)).toMatchObject({ title: "새 제목", version: 2 });
    expect(await svc("publish_hub_save_item", [U.ADMIN, id, 1, "x", "", "", [], "[]", null, null])).toMatchObject({ ok: false, code: "CONFLICT" });
    for (const bad of [
      ["", "", "", [], "[]", null, null],
      ["t", "", "가".repeat(301), [], "[]", null, null],
      ["t", "", "", ["띄어 쓰기"], "[]", null, null],
      ["t", "", "", [], JSON.stringify([{ path: "../x.jpg" }]), null, null],
      ["t", "", "", [], JSON.stringify([{ path: "a.jpg", extra: 1 }]), null, null],
      ["t", "", "", [], JSON.stringify([{ path: "a.jpg" }]), 1, null],
      ["t", "", "", [], "[]", null, "http://a.com"],
    ]) {
      expect(await svc("publish_hub_save_item", [U.ADMIN, null, null, ...bad]), JSON.stringify(bad)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    }
    await expect(svc("publish_hub_save_item", [U.MEMBER, null, null, "t", "", "", [], "[]", null, null])).rejects.toThrow(/approved distribution admin/);
    const audit = await one("select count(*)::int n from public.audit_events where target_type = 'publish_hub_item' and target_id = $1", [id]);
    expect(audit.n).toBe(2);
  });
});

describe("발행 누름과 발행기", () => {
  it("한꺼번에: 미리보기 없는 플랫폼이 하나라도 있으면 아무것도 안 바뀜", async () => {
    const it0 = await newItem();
    await newTarget(it0.id as string, "threads");
    expect(await svc("publish_hub_queue", [U.ADMIN, it0.id, ["threads", "wordpress"], null])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect((await one("select status from public.publish_hub_targets where item_id = $1", [it0.id])).status).toBe("draft");
    expect(await svc("publish_hub_queue", [U.ADMIN, it0.id, ["threads"], new Date(Date.now() + 91 * 86400e3).toISOString()])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });

  it("queued → 임대 → 마지막 요청 표시(1회만) → 올라감(주소 필요) / 다른 일꾼은 결과를 못 씀", async () => {
    const it1 = await newItem();
    await newTarget(it1.id as string, "threads");
    const q = await svc("publish_hub_queue", [U.ADMIN, it1.id, ["threads", "threads"], null]);
    expect(q.ok).toBe(true);
    expect((q.targets as Record<string, unknown>[])[0]).toMatchObject({ status: "queued" });
    const c = await svc("publish_hub_claim", [W, 120, null]);
    const t = c.target as Record<string, unknown>;
    expect(t).toMatchObject({ status: "publishing", final_sent: false });
    expect((c.item as Record<string, unknown>).id).toBe(it1.id);
    // 같은 줄은 다시 임대되지 않음
    expect((await svc("publish_hub_claim", ["hub-worker:2", 120, t.id])).target).toBeNull();
    // 마지막 요청 전에는 올라감·모름 불가
    expect(await svc("publish_hub_record_result", [t.id, W, "published", null, "1", null, null, null])).toMatchObject({ ok: false, code: "FINAL_NOT_MARKED" });
    expect(await svc("publish_hub_mark_final", [t.id, "hub-worker:2", null])).toMatchObject({ ok: false, code: "LEASE_LOST" });
    expect((await svc("publish_hub_mark_final", [t.id, W, "kit-row-1"])).ok).toBe(true);
    expect(await svc("publish_hub_mark_final", [t.id, W, null])).toMatchObject({ ok: false, code: "FINAL_ALREADY_SENT" });
    expect(await svc("publish_hub_record_result", [t.id, W, "published", null, null, null, null, null])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await svc("publish_hub_record_result", [t.id, W, "needs_human", null, null, null, null, null])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await svc("publish_hub_record_result", [t.id, "hub-worker:2", "published", null, "1", null, null, null])).toMatchObject({ ok: false, code: "LEASE_LOST" });
    const done = await svc("publish_hub_record_result", [t.id, W, "published", null, "18000001", "https://www.threads.com/@x/post/1", null, null]);
    expect(target(done)).toMatchObject({ status: "published", kit_ref: "kit-row-1", final_attempts: 1, external_url: "https://www.threads.com/@x/post/1" });
    expect((await one("select lease_owner, lease_until from public.publish_hub_targets where id = $1", [t.id]))).toEqual({ lease_owner: null, lease_until: null });
    // 올라간 줄은 다시 발행 누름 불가
    expect(await svc("publish_hub_queue", [U.ADMIN, it1.id, ["threads"], null])).toMatchObject({ ok: false, code: "INVALID_TRANSITION" });
  });

  it("예약 시각 전에는 임대 안 됨, 취소는 대기 중일 때만", async () => {
    const it2 = await newItem();
    const t0 = await newTarget(it2.id as string, "threads");
    await svc("publish_hub_queue", [U.ADMIN, it2.id, ["threads"], new Date(Date.now() + 3600e3).toISOString()]);
    expect((await svc("publish_hub_claim", [W, 60, t0.id])).target).toBeNull();
    const cur = await one("select version from public.publish_hub_targets where id = $1", [t0.id]);
    const cancel = await svc("publish_hub_cancel_target", [U.ADMIN, t0.id, cur.version]);
    expect(target(cancel).status).toBe("cancelled");
    expect(await svc("publish_hub_cancel_target", [U.ADMIN, t0.id, (target(cancel).version as number)])).toMatchObject({ ok: false, code: "INVALID_TRANSITION" });
  });

  it("임대 끊김: 마지막 요청 전이면 다시 queued, 보낸 뒤면 unknown(자동 재전송 없음) → 다시 보내기 승인 1회", async () => {
    const it3 = await newItem();
    const a = await newTarget(it3.id as string, "threads");
    const b = await newTarget(it3.id as string, "wordpress", { title: "제목", content_html: "<p>본문</p>", excerpt: "", tags: [], images: [], featured_index: null });
    await svc("publish_hub_queue", [U.ADMIN, it3.id, ["threads", "wordpress"], null]);
    const ca = await svc("publish_hub_claim", [W, 60, a.id]);
    const cb = await svc("publish_hub_claim", [W, 60, b.id]);
    expect((ca.target as Record<string, unknown>).status).toBe("publishing");
    await svc("publish_hub_mark_final", [b.id, W, null]);
    await db.query("update public.publish_hub_targets set lease_until = now() - interval '1 second' where item_id = $1", [it3.id]); // run()은 되돌리므로 바로 실행
    // 끝난 임대로는 마지막 요청 표시 불가
    expect(await svc("publish_hub_mark_final", [a.id, W, null])).toMatchObject({ ok: false, code: "LEASE_LOST" });
    // 다음 임대가 정리: a(보내기 전)는 queued로 돌아와 바로 다시 임대됨, b(보낸 뒤)는 unknown
    const again = await svc("publish_hub_claim", ["hub-worker:2", 60, a.id]);
    expect((again.target as Record<string, unknown>).id).toBe(a.id);
    const bRow = await one("select status, error_code, final_attempts, resend_approvals, version from public.publish_hub_targets where id = $1", [b.id]);
    expect(bRow).toMatchObject({ status: "unknown", error_code: "LEASE_EXPIRED_AFTER_SEND", final_attempts: 1, resend_approvals: 0 });
    expect(cb.target).toBeTruthy();
    // unknown은 발행 누름으로 다시 못 보냄, 사유 없는 승인도 안 됨
    expect(await svc("publish_hub_queue", [U.ADMIN, it3.id, ["wordpress"], null])).toMatchObject({ ok: false, code: "INVALID_TRANSITION" });
    expect(await svc("publish_hub_resolve", [U.ADMIN, b.id, bRow.version, "approve_resend", null, null])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    const ok = await svc("publish_hub_resolve", [U.ADMIN, b.id, bRow.version, "approve_resend", null, "워드프레스 글 목록에 없음 확인"]);
    expect(target(ok)).toMatchObject({ status: "queued", resend_approvals: 1, final_sent: false });
    const c2 = await svc("publish_hub_claim", [W, 60, b.id]);
    expect((await svc("publish_hub_mark_final", [b.id, W, null])).ok).toBe(true);
    expect(await svc("publish_hub_mark_final", [b.id, W, null])).toMatchObject({ ok: false, code: "FINAL_ALREADY_SENT" });
    expect(c2.target).toBeTruthy();
    const unk = await svc("publish_hub_record_result", [b.id, W, "unknown", null, null, null, "TIMEOUT", "응답 없음"]);
    expect(target(unk)).toMatchObject({ status: "unknown", final_attempts: 2, resend_approvals: 1 });
    const fixed = await svc("publish_hub_resolve", [U.ADMIN, b.id, target(unk).version, "mark_published", "https://blog.wonderfulodyssey.com/?p=7", null]);
    expect(target(fixed)).toMatchObject({ status: "published", external_url: "https://blog.wonderfulodyssey.com/?p=7" });
    const audit = await one("select count(*)::int n from public.audit_events where action = 'publish_hub.resolve' and target_id = $1", [b.id]);
    expect(audit.n).toBe(2);
  });

  it("제약: 승인 없이 마지막 요청 2번, 임대 없는 발행 중, 주소 없는 올라감, 쓰레드의 사람 발행 대기는 DB가 막음", async () => {
    const it4 = await newItem();
    const t = await newTarget(it4.id as string, "threads");
    for (const sql of [
      "update public.publish_hub_targets set final_attempts = 2 where id = $1",
      "update public.publish_hub_targets set status = 'publishing' where id = $1",
      "update public.publish_hub_targets set status = 'published' where id = $1",
      "update public.publish_hub_targets set status = 'needs_human' where id = $1",
    ]) {
      const r = await owner(sql, [t.id]);
      expect(r.ok, sql).toBe(false);
      expect(r.code, sql).toBe("23514");
    }
  });

  it("보호 트리거: 표 주인 권한 직접 SQL로도 두 수 되돌리기·승인 수 올리기·보낸 줄 지우고 다시 만들기·비우기 불가", async () => {
    const it6 = await newItem();
    const t = await newTarget(it6.id as string, "threads");
    await svc("publish_hub_queue", [U.ADMIN, it6.id, ["threads"], null]);
    await svc("publish_hub_claim", [W, 60, t.id]);
    expect((await svc("publish_hub_mark_final", [t.id, W, null])).ok).toBe(true);
    await svc("publish_hub_record_result", [t.id, W, "unknown", null, null, null, "TIMEOUT", "응답 없음"]);
    const blocked: [string, unknown[], RegExp][] = [
      ["update public.publish_hub_targets set final_attempts = 0 where id = $1", [t.id], /final_attempts may only grow/],
      ["update public.publish_hub_targets set resend_approvals = resend_approvals + 1 where id = $1", [t.id], /only via publish_hub_resolve/],
      ["update public.publish_hub_targets set resend_approvals = resend_approvals + 1, status = 'queued' where id = $1", [t.id], /only via publish_hub_resolve/],
      ["update public.publish_hub_targets set resend_approvals = 0, final_attempts = 0 where id = $1", [t.id], /may only grow/],
      ["update public.publish_hub_targets set final_attempts = final_attempts + 2, resend_approvals = resend_approvals + 2 where id = $1", [t.id], /may only grow by one/],
      ["update public.publish_hub_targets set platform = 'wordpress' where id = $1", [t.id], /immutable/],
      ["delete from public.publish_hub_targets where id = $1", [t.id], /cannot be deleted/],
      ["insert into public.publish_hub_targets (item_id, platform, created_by, final_attempts, resend_approvals) values ($1, 'wordpress', $2, 1, 1)", [it6.id, U.ADMIN], /must start with/],
      // 공통 원문(20261210160000)의 보관 미리보기 표가 이 표를 참조해 그냥 비우기는 외래 키(0A000)가 먼저 막는다. 참조를 넘는 cascade도 보호 트리거가 막는지 따로 본다.
      ["truncate public.publish_hub_targets cascade", [], /cannot be truncated/],
    ];
    // 표 주인 권한으로 실행하고 오류 코드·문장을 받는다(되돌림)
    const ownerErr = async (sql: string, params: unknown[]) => {
      await db.exec("begin");
      try {
        await db.query(sql, params);
        return { code: null as string | null, message: "" };
      } catch (e) {
        const err = e as { code?: string; message?: string };
        return { code: err.code ?? null, message: err.message ?? "" };
      } finally {
        await db.exec("rollback");
      }
    };
    const plain = await ownerErr("truncate public.publish_hub_targets", []);
    expect(plain.code).toBe("0A000");
    expect(plain.message).toMatch(/foreign key/);
    for (const [sql, params, msg] of blocked) {
      const r = await ownerErr(sql, params);
      expect(r.code, sql).toBe("23514");
      expect(r.message, sql).toMatch(msg);
    }
    // 승인 함수(사유·감사)로는 오른다, 보낸 적 없는 초안 줄은 지울 수 있다
    const row = await one("select version from public.publish_hub_targets where id = $1", [t.id]);
    const ok = await svc("publish_hub_resolve", [U.ADMIN, t.id, row.version, "approve_resend", null, "Threads에 없음 확인"]);
    expect(target(ok)).toMatchObject({ status: "queued", resend_approvals: 1, final_attempts: 1 });
    const draft = await newTarget(it6.id as string, "wordpress", { title: "t", content_html: "<p>a</p>", excerpt: "", tags: [], images: [], featured_index: null });
    expect((await owner("delete from public.publish_hub_targets where id = $1", [draft.id])).ok).toBe(true);
  });

  it("네이버: 사람 발행 대기 → 관리자가 주소 적기 / 닫기", async () => {
    const it5 = await newItem();
    const n = await newTarget(it5.id as string, "naver_blog", { title: "제목", content_html: "<p>본문</p>", tags: [] });
    await svc("publish_hub_queue", [U.ADMIN, it5.id, ["naver_blog"], null]);
    await svc("publish_hub_claim", [W, 60, n.id]);
    const r = await svc("publish_hub_record_result", [n.id, W, "needs_human", "123", null, null, null, null]);
    expect(target(r)).toMatchObject({ status: "needs_human", kit_ref: "123", final_attempts: 0 });
    expect(await svc("publish_hub_resolve", [U.ADMIN, n.id, target(r).version, "mark_published", "http://blog.naver.com/x", null])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    const d = await svc("publish_hub_resolve", [U.ADMIN, n.id, target(r).version, "dismiss", null, "올리지 않기로 함"]);
    expect(target(d).status).toBe("cancelled");
    // 보낸 적 없는 줄은 다시 발행 누름 가능
    expect((await svc("publish_hub_queue", [U.ADMIN, it5.id, ["naver_blog"], null])).ok).toBe(true);
    // R2: 사람 발행 대기에 안내(예전 내용)를 함께 남김, 안내 없이 기록하면 칸이 비워짐
    await svc("publish_hub_claim", [W, 60, n.id]);
    const r2 = await svc("publish_hub_record_result", [n.id, W, "needs_human", "123", null, null, "NAVER_OLD_CONTENT", "네이버 입력기의 글은 예전 내용입니다."]);
    expect(target(r2)).toMatchObject({ status: "needs_human", kit_ref: "123", error_code: "NAVER_OLD_CONTENT", error_message: "네이버 입력기의 글은 예전 내용입니다." });
    const d2 = await svc("publish_hub_resolve", [U.ADMIN, n.id, target(r2).version, "dismiss", null, "다시 보냄"]);
    expect(target(d2).status).toBe("cancelled");
    expect((await svc("publish_hub_queue", [U.ADMIN, it5.id, ["naver_blog"], null])).ok).toBe(true);
    await svc("publish_hub_claim", [W, 60, n.id]);
    const r3 = await svc("publish_hub_record_result", [n.id, W, "needs_human", "123", null, null, null, "코드 없는 문구는 버림"]);
    expect(target(r3)).toMatchObject({ status: "needs_human", error_code: null, error_message: null });
  });

  it("보내는 중인 줄이 있으면 보관 불가, 보관한 원문은 고칠 수 없음", async () => {
    const it6 = await newItem();
    await newTarget(it6.id as string, "threads");
    await svc("publish_hub_queue", [U.ADMIN, it6.id, ["threads"], null]);
    expect(await svc("publish_hub_archive_item", [U.ADMIN, it6.id, 1])).toMatchObject({ ok: false, code: "INVALID_TRANSITION" });
    const it7 = await newItem();
    const a = await svc("publish_hub_archive_item", [U.ADMIN, it7.id, 1]);
    expect(item(a).archived_at).toBeTruthy();
    expect(await svc("publish_hub_save_item", [U.ADMIN, it7.id, 2, "t", "", "", [], "[]", null, null])).toMatchObject({ ok: false, code: "INVALID_TRANSITION" });
    const list = await svc("publish_hub_list_items", [U.ADMIN, 200, false]);
    expect((list.items as Record<string, unknown>[]).some((x) => x.id === it7.id)).toBe(false);
    const all = await svc("publish_hub_list_items", [U.ADMIN, 200, true]);
    expect((all.items as Record<string, unknown>[]).some((x) => x.id === it7.id)).toBe(true);
    const got = await svc("publish_hub_get_item", [U.ADMIN, it6.id]);
    expect((got.targets as unknown[]).length).toBe(1);
  });
});

describe("R3 상태 전이: 한 번 보낸 줄의 미리보기 고침과 막다른 길 훑기", () => {
  const NB = { title: "제목", content_html: "<p>본문</p>", tags: [] };
  const ver = async (id: unknown) => Number((await one("select version from public.publish_hub_targets where id = $1", [id])).version);
  const st = async (id: unknown) => one("select status, final_attempts, resend_approvals, error_code, error_message, preview from public.publish_hub_targets where id = $1", [id]);

  it("재현(실제 DB): 인스타 거절(보낸 뒤 실패) → 미리보기 고쳐 저장(상태·이유 그대로) → 다시 보내기 승인 → 대기열 → 올라감", async () => {
    const it1 = await newItem();
    const t = await newTarget(it1.id as string, "instagram", { caption: "옛 글", images: [{ path: "hub/a.jpg" }] });
    expect((await svc("publish_hub_queue", [U.ADMIN, it1.id, ["instagram"], null])).ok).toBe(true);
    await svc("publish_hub_claim", [W, 60, t.id]);
    expect((await svc("publish_hub_mark_final", [t.id, W, null])).ok).toBe(true);
    await svc("publish_hub_record_result", [t.id, W, "failed", null, null, null, "INSTAGRAM_FAILED", "Instagram이 게시를 거절했습니다."]);
    expect(await st(t.id)).toMatchObject({ status: "failed", final_attempts: 1, resend_approvals: 0 });
    // 고쳐 저장: 상태(failed)와 이유는 그대로, 미리보기만 바뀜
    const sv = await svc("publish_hub_save_target", [U.ADMIN, it1.id, "instagram", JSON.stringify({ caption: "고친 글", images: [{ path: "hub/a.jpg" }] }), await ver(t.id)]);
    expect(sv.ok, JSON.stringify(sv)).toBe(true);
    expect(target(sv)).toMatchObject({ status: "failed", error_code: "INSTAGRAM_FAILED" });
    expect(((await st(t.id)).preview as { caption: string }).caption).toBe("고친 글");
    // 발행 누름은 여전히 막힘(이미 보낸 줄), 다시 보내기 승인으로 대기열
    expect(await svc("publish_hub_queue", [U.ADMIN, it1.id, ["instagram"], null])).toMatchObject({ ok: false, code: "INVALID_TRANSITION" });
    const ap = await svc("publish_hub_resolve", [U.ADMIN, t.id, await ver(t.id), "approve_resend", null, "글을 고쳐 다시 보냄"]);
    expect(target(ap)).toMatchObject({ status: "queued", final_attempts: 1, resend_approvals: 1 });
    await svc("publish_hub_claim", [W, 60, t.id]);
    expect((await svc("publish_hub_mark_final", [t.id, W, null])).ok).toBe(true);
    const done = await svc("publish_hub_record_result", [t.id, W, "published", null, "m-2", "https://www.instagram.com/p/y/", null, null]);
    expect(target(done)).toMatchObject({ status: "published", final_attempts: 2, resend_approvals: 1 });
    expect(((await st(t.id)).preview as { caption: string }).caption).toBe("고친 글");
  });

  it("전이 표: 상태(보냄 여부)마다 여섯 동작의 허용 여부, 끝난 줄(올라감) 말고는 모두 빠져나갈 길이 있음", async () => {
    type Reach = "draft" | "queued" | "failed" | "failed_sent" | "unknown_sent" | "needs_human_sent" | "cancelled" | "cancelled_sent" | "published_sent";
    // 상태마다 실제 함수 흐름으로 새 줄을 만든다(보호 트리거 때문에 SQL로 상태를 바꾸지 않음)
    async function reach(r: Reach): Promise<{ itemId: string; id: string }> {
      const it = await newItem();
      const itemId = it.id as string;
      const t = await newTarget(itemId, "naver_blog", NB);
      const id = t.id as string;
      if (r === "draft") return { itemId, id };
      expect((await svc("publish_hub_queue", [U.ADMIN, itemId, ["naver_blog"], null])).ok).toBe(true);
      if (r === "queued") return { itemId, id };
      if (r === "cancelled") {
        expect((await svc("publish_hub_cancel_target", [U.ADMIN, id, await ver(id)])).ok).toBe(true);
        return { itemId, id };
      }
      await svc("publish_hub_claim", [W, 60, id]);
      if (r === "failed") {
        await svc("publish_hub_record_result", [id, W, "failed", null, null, null, "KIT_CREATE_FAILED", "보내기 전 실패"]);
        return { itemId, id };
      }
      expect((await svc("publish_hub_mark_final", [id, W, "k1"])).ok).toBe(true);
      if (r === "failed_sent") await svc("publish_hub_record_result", [id, W, "failed", "k1", null, null, "HANDOFF_FAILED", "보낸 뒤 실패"]);
      if (r === "unknown_sent" || r === "cancelled_sent") await svc("publish_hub_record_result", [id, W, "unknown", "k1", null, null, "TIMEOUT", "응답 없음"]);
      if (r === "needs_human_sent") await svc("publish_hub_record_result", [id, W, "needs_human", "k1", null, null, null, null]);
      if (r === "published_sent") await svc("publish_hub_record_result", [id, W, "published", "k1", null, "https://blog.naver.com/x/1", null, null]);
      if (r === "cancelled_sent") expect((await svc("publish_hub_resolve", [U.ADMIN, id, await ver(id), "dismiss", null, "닫음"])).ok).toBe(true);
      return { itemId, id };
    }
    type Act = "save" | "queue" | "approve" | "dismiss" | "mark" | "cancel";
    const ACTS: Act[] = ["save", "queue", "approve", "dismiss", "mark", "cancel"];
    async function act(a: Act, x: { itemId: string; id: string }): Promise<R> {
      const v = await ver(x.id);
      if (a === "save") return svc("publish_hub_save_target", [U.ADMIN, x.itemId, "naver_blog", JSON.stringify({ ...NB, title: "고친 제목" }), v]);
      if (a === "queue") return svc("publish_hub_queue", [U.ADMIN, x.itemId, ["naver_blog"], null]);
      if (a === "approve") return svc("publish_hub_resolve", [U.ADMIN, x.id, v, "approve_resend", null, "다시 보냄"]);
      if (a === "dismiss") return svc("publish_hub_resolve", [U.ADMIN, x.id, v, "dismiss", null, "닫음"]);
      if (a === "mark") return svc("publish_hub_resolve", [U.ADMIN, x.id, v, "mark_published", "https://blog.naver.com/x/2", null]);
      return svc("publish_hub_cancel_target", [U.ADMIN, x.id, v]);
    }
    // 기대: [save 뒤 상태 또는 "-"(거절), queue, approve, dismiss, mark, cancel]
    const EXPECT: Record<Reach, [string, boolean, boolean, boolean, boolean, boolean]> = {
      draft: ["draft", true, false, false, false, false],
      queued: ["-", false, false, false, false, true],
      failed: ["draft", true, false, true, true, false],
      failed_sent: ["failed", false, true, true, true, false],
      unknown_sent: ["-", false, true, true, true, false],
      needs_human_sent: ["-", false, false, true, true, false],
      cancelled: ["draft", true, false, false, false, false],
      cancelled_sent: ["cancelled", false, true, false, false, false],
      published_sent: ["-", false, false, false, false, false],
    };
    const got: Record<string, unknown[]> = {};
    for (const r of Object.keys(EXPECT) as Reach[]) {
      const row: unknown[] = [];
      for (const a of ACTS) {
        const x = await reach(r);
        const res = await act(a, x);
        row.push(a === "save" ? (res.ok ? (await st(x.id)).status : "-") : res.ok === true);
      }
      got[r] = row;
    }
    expect(got).toEqual(EXPECT);
    // 막다른 길 없음: 올라감 말고는 한 동작으로 대기열에 가거나(queue·approve), 닫기·취소로 다른 상태로 가고,
    // 고쳐 저장한 뒤에도 같은 행의 다음 동작이 남는다(보낸 줄은 저장 뒤 상태가 그대로라 승인이 그대로 가능)
    for (const [r, e] of Object.entries(EXPECT)) {
      if (r === "published_sent") continue;
      expect(e.slice(1).some(Boolean), r).toBe(true);
      if (e[0] !== "-") {
        const after = EXPECT[(e[0] === "draft" ? "draft" : r) as Reach];
        expect(after.slice(1).some(Boolean), `${r} 저장 뒤`).toBe(true);
      }
    }
  }, 120_000);
});

describe("설정·스위치·키 provider", () => {
  it("설정: 기본 임시 글, 주소·사용자 이름 검사, 판 번호, 비밀번호 저장 여부만 보임", async () => {
    const g = await svc("publish_hub_get_settings", [U.ADMIN]);
    expect(g.settings).toMatchObject({ wp_post_status: "draft", wp_site_url: null, wp_password_saved: false, version: 1 });
    expect(await svc("publish_hub_save_settings", [U.ADMIN, 1, "http://blog.wonderfulodyssey.com", null, null, "draft", null])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await svc("publish_hub_save_settings", [U.ADMIN, 1, null, "a:b", null, "draft", null])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    const s = await svc("publish_hub_save_settings", [U.ADMIN, 1, "https://blog.wonderfulodyssey.com/", "owner", 3, "draft", "https://wonderful.tistory.com"]);
    expect(s.settings).toMatchObject({ wp_site_url: "https://blog.wonderfulodyssey.com", wp_username: "owner", wp_default_category_id: 3, version: 2 });
    expect(await svc("publish_hub_save_settings", [U.ADMIN, 1, null, null, null, "draft", null])).toMatchObject({ ok: false, code: "CONFLICT" });
    // 워드프레스 비밀번호는 기존 키 저장 함수로(가짜 봉투)
    await svc("distribution_save_operator_api_key", [U.ADMIN, "wordpress_app_password", 1, 1, "QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB", "MTIzNDU2Nzg5MDEy", "MTIzNDU2Nzg5MDEyMzQ1Ng=="]).catch((e) => {
      throw e;
    });
    expect(((await svc("publish_hub_get_settings", [U.ADMIN])).settings as Record<string, unknown>).wp_password_saved).toBe(true);
    const rs = await svc("publish_hub_read_settings", []);
    expect(JSON.stringify(rs)).not.toContain("QUFB");
  });

  it("스위치: 기존 읽기는 원래 네 행 그대로(옛 서버 코드 보호), 허브 읽기는 global·wordpress·tistory·blogger(12-12 구글 블로그 되살림), 판정은 전역 AND 플랫폼", async () => {
    const base = (await svc("distribution_get_live_controls", [U.ADMIN])) as unknown as Record<string, unknown>[];
    expect(base.map((c) => c.scope)).toEqual(["global", "blog", "threads", "instagram"]);
    const hub = (await svc("distribution_get_hub_live_controls", [U.ADMIN])) as unknown as Record<string, unknown>[];
    expect(hub.map((c) => c.scope)).toEqual(["global", "wordpress", "tistory", "blogger"]);
    expect(hub.every((c) => c.live_enabled === false && c.version === 1)).toBe(true);
    const gate = async (p: string) => (await one(`select public.publish_hub_live_gate($1) g`, [p])).g;
    expect(await gate("wordpress")).toBe(false);
    await svc("distribution_set_live_control", [U.ADMIN, "wordpress", true, 1, "시험 켬"]);
    expect(await gate("wordpress")).toBe(false); // 전역 꺼짐
    await svc("distribution_set_live_control", [U.ADMIN, "global", true, 1, "시험 켬"]);
    expect(await gate("wordpress")).toBe(true);
    expect(await gate("tistory")).toBe(false);
    expect(await gate("blogger")).toBe(false); // blogger 스위치는 처음 꺼짐
    await svc("distribution_set_live_control", [U.ADMIN, "blogger", true, 1, "시험 켬"]);
    expect(await gate("blogger")).toBe(true);
    expect(await gate("wordpress")).toBe(true); // 다른 스위치에 영향 없음
    await svc("distribution_set_live_control", [U.ADMIN, "blogger", false, 2, "시험 끔"]);
    expect(await gate("naver_blog")).toBe(false); // blog 스위치
    expect(await gate("facebook")).toBe(false);
    await expect(svc("distribution_set_live_control", [U.ADMIN, "facebook", true, 1, "x"])).rejects.toThrow(/unknown runtime control scope/);
    await svc("distribution_set_live_control", [U.ADMIN, "global", false, 2, "시험 끔"]);
  });

  it("권한: 앱 역할은 허브 함수·표 모두 막힘, 내부 도우미는 서버 키도 못 부름", async () => {
    for (const role of ["anon", "authenticated"] as const) {
      const f = await run(db, role, U.ADMIN, `select public.publish_hub_list_items('${U.ADMIN}', 10, false)`);
      expect(f.code, role).toBe("42501");
      const t = await run(db, role, U.ADMIN, "select * from public.publish_hub_items");
      expect(t.code, role).toBe("42501");
    }
    const s = await run(db, "service_role", null, "select * from public.publish_hub_targets");
    expect(s.code).toBe("42501");
    const h = await run(db, "service_role", null, "select public.publish_hub_sweep_leases()");
    expect(h.code).toBe("42501");
  });
});

// ---------------------------------------------------------------------
async function dbUpTo(through: boolean, skip: string[] = []): Promise<Db> {
  const d = await emptyDb();
  await d.exec(readFileSync(join(ROOT, "tests", "db", "supabase-stub.sql"), "utf8"));
  for (const f of migrationFiles()) {
    const name = basename(f);
    if (skip.some((p) => name.startsWith(p))) continue;
    if (name < MIG_NAME || (through && name === MIG_NAME)) await d.exec(readFileSync(f, "utf8"));
  }
  return d;
}
const SNAP = `
select 'fn' k, p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' v, md5(p.prosrc) x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
union all select 'fpriv', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || r.rolname, has_function_privilege(r.oid, p.oid, 'EXECUTE')::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r where n.nspname = 'public' and r.rolname in ('anon', 'authenticated', 'service_role')
union all select 'con', r.relname || '.' || co.conname, pg_get_constraintdef(co.oid) from pg_constraint co join pg_class r on r.oid = co.conrelid join pg_namespace n on n.oid = r.relnamespace where n.nspname = 'public' and co.contype <> 'n'
union all select 'rel', c.relname, c.relkind::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'i')
union all select 'trg', c.relname || '.' || t.tgname, md5(pg_get_triggerdef(t.oid)) || t.tgenabled::text from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and not t.tgisinternal
union all select 'row', 'runtime_controls.' || scope, live_enabled::text || version from public.distribution_runtime_controls
order by 1, 2, 3`;
const snap = async (d: Db) => (await d.query(SNAP)).rows.map((r) => `${r.k} ${r.v} ${r.x}`).join("\n");
const pre = async (d: Db) => {
  const r = (await d.exec(ops("PRECHECK.sql"))) as { rows: Record<string, unknown>[] }[];
  return r[r.length - 1]!.rows[0]!;
};
const fails = async (d: Db, sql: string) => {
  try {
    await d.exec(sql);
    return null;
  } catch (e) {
    await d.exec("rollback").catch(() => undefined);
    return String((e as Error).message);
  }
};

describe("허브 migration 멈춤 조건과 운영 준비물 왕복", () => {
  it("PRECHECK before → APPLY → after(새 DB와 같음, 스위치 꺼짐) → 다시 APPLY 멈춤 → ROLLBACK → 적용 전과 같음 → 다시 ROLLBACK 멈춤 → 다시 APPLY", async () => {
    const d = await dbUpTo(false);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true, applied_ok: false, new_objects: 0 });
    const s0 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect(await pre(d)).toMatchObject({ state: "after", applied_ok: true, new_objects: 26, sr_exec: 17, client_exec: 0, hidden_exec: false, table_open: false, guard_triggers: 2, hub_switches_off: true });
    const ref = await dbUpTo(true);
    expect(await snap(d)).toBe(await snap(ref));
    await ref.close();
    const s1 = await snap(d);
    expect(await fails(d, ops("APPLY.sql"))).toContain("허브 멈춤");
    expect(await snap(d)).toBe(s1);
    expect(await fails(d, ops("ROLLBACK.sql"))).toBeNull();
    expect(await snap(d)).toBe(s0);
    expect(await pre(d)).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("허브 ROLLBACK 멈춤");
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect((await pre(d)).applied_ok).toBe(true);
    await d.close();
  });

  it("회원 R2·R3 없이(5697714 상태)도 적용되고 PRECHECK after", async () => {
    const d = await dbUpTo(false, ["20261209200000", "20261209210000"]);
    expect((await pre(d)).ok_to_apply).toBe(true);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    expect((await pre(d)).applied_ok).toBe(true);
    await d.close();
  });

  it("허브 자료가 있으면 ROLLBACK 멈춤(아무것도 안 바뀜)", async () => {
    const d = await dbUpTo(true);
    await d.exec(`insert into auth.users (id, email_confirmed_at) values ('${U.ADMIN}', now());
      update public.profiles set approval_status = 'approved' where id = '${U.ADMIN}';
      insert into public.role_assignments (user_id, role) values ('${U.ADMIN}', 'admin');
      select public.publish_hub_save_item('${U.ADMIN}', null, null, 't', '', '', '{}', '[]', null, null);`);
    const s0 = await snap(d);
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("허브 자료");
    expect(await snap(d)).toBe(s0);
    await d.close();
  });

  it("스위치 함수가 CRLF 판이어도 통과, 다른 판이면 멈춤, scope 목록이 다르면 멈춤", async () => {
    const d = await dbUpTo(false);
    const def = (await d.query("select pg_get_functiondef('public.distribution_get_live_controls(uuid)'::regprocedure) s")).rows[0]!.s as string;
    await d.exec(def.replace(/\n/g, "\r\n"));
    expect((await pre(d)).ok_to_apply).toBe(true);
    expect(await fails(d, ops("APPLY.sql"))).toBeNull();
    await d.close();
    const e = await dbUpTo(false);
    await e.exec(def.replace("order by array_position", "order by 1, array_position"));
    const s0 = await snap(e);
    expect(await fails(e, `begin; ${MIG} commit;`)).toContain("예상한 판이 아닙니다");
    expect(await snap(e)).toBe(s0);
    expect((await pre(e)).state).toBe("partial");
    await e.close();
    const g = await dbUpTo(false);
    await g.exec(`alter table public.distribution_runtime_controls drop constraint distribution_runtime_controls_scope_check;
      alter table public.distribution_runtime_controls add constraint distribution_runtime_controls_scope_check check (scope in ('global', 'blog', 'threads', 'instagram', 'facebook'))`);
    expect(await fails(g, `begin; ${MIG} commit;`)).toContain("scope 목록");
    await g.close();
  });
});
