/** Threads 최종 게시의 불확실 상태는 저장되지만 예약 claim 대상에서 제외된다. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;
const ADMIN = "00000000-0000-4000-8000-0000000000c1";
const CLAIMED = "00000000-0000-4000-8000-0000000000c2";

beforeAll(async () => {
  db = await freshDb();
  await exec(db, `insert into auth.users (id) values ('${ADMIN}');
    insert into public.profiles (id,display_name,approval_status) values ('${ADMIN}','threads test','approved') on conflict (id) do update set approval_status='approved';
    insert into public.role_assignments (user_id,role,granted_by) values ('${ADMIN}','admin','${ADMIN}');
    insert into public.threads_posts (user_id,content,status) values ('${ADMIN}','ambiguous post','publish_unknown');`);
});

afterAll(async () => { await db?.close?.(); });

describe("Threads Kit 게시 결과 불확실 상태", () => {
  it("publish_unknown을 저장하고 자동 예약 claim에서 제외한다", async () => {
    const saved = await db.query("select status from public.threads_posts where user_id=$1", [ADMIN]);
    expect(saved.rows).toEqual([{ status: "publish_unknown" }]);

    const claim = await run(db, "service_role", null,
      `select * from public.kit_threads_claim_due_posts('threads-unknown-test','${ADMIN}',10)`);
    expect(claim).toMatchObject({ ok: true, rows: [] });
  });

  it("불확실 상태 행도 일반 dispatch worker 소유를 갖지 않는다", async () => {
    const row = await db.query("select status,dispatch_worker_id,dispatch_started_at from public.threads_posts where user_id=$1", [ADMIN]);
    expect(row.rows).toEqual([{ status: "publish_unknown", dispatch_worker_id: null, dispatch_started_at: null }]);
  });

  it("worker가 게시 결과 불확실을 완료하면 worker claim을 풀고 수동 확인 상태로 전환한다", async () => {
    await exec(db, `insert into public.threads_posts (id,user_id,content,status,dispatch_worker_id,dispatch_started_at)
      values ('${CLAIMED}','${ADMIN}','in-flight post','publishing','threads-worker-1',now());`);
    const done = await db.query(
      `select public.kit_threads_complete_post($1,$2,'threads-worker-1',false,null,null,'publish response timeout',true) as completed`,
      [ADMIN, CLAIMED],
    );
    expect(done.rows).toEqual([{ completed: true }]);
    const row = await db.query("select status,dispatch_worker_id,dispatch_started_at,error_message from public.threads_posts where id=$1", [CLAIMED]);
    expect(row.rows).toEqual([{ status: "publish_unknown", dispatch_worker_id: null, dispatch_started_at: null, error_message: "publish response timeout" }]);
  });
});
