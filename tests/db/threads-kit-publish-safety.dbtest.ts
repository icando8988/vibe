/**
 * 쓰레드 키트 게시 안전 장치(BE-THREADS-PUBLISH-SAFETY)의 DB 쪽 확인 — DB 변경 없이 지금 규칙(트리거·제약)으로 되는지.
 * kit-dispatch.ts가 service_role로 보내는 update와 같은 SQL을 돌린다.
 * 1. 예약으로 되돌리기: 이 실행이 잡은 「게시 중」 글만 scheduled로(다른 일꾼·다른 상태는 안 바뀜). 연결이 죽었으면 트리거가 거절 → 코드는 failed로 남김.
 * 2. 멈춘 글 정리: 10분 넘은 「게시 중」만 publish_unknown, 그 뒤 예약 claim에 다시 잡히지 않음. 관리자가 아닌 주인 글은 트리거가 거절(코드는 한 건씩이라 나머지 진행).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;
const ADMIN = "00000000-0000-4000-8000-0000000000d1";
const MEMBER = "00000000-0000-4000-8000-0000000000d2";
const CONN = "00000000-0000-4000-8000-0000000000d3";
const DEAD_CONN = "00000000-0000-4000-8000-0000000000d4";
const P_MINE = "00000000-0000-4000-8000-0000000000e1";
const P_OTHER_WORKER = "00000000-0000-4000-8000-0000000000e2";
const P_DEAD = "00000000-0000-4000-8000-0000000000e3";
const P_STUCK = "00000000-0000-4000-8000-0000000000e4";
const P_FRESH = "00000000-0000-4000-8000-0000000000e5";
const P_MEMBER_STUCK = "00000000-0000-4000-8000-0000000000e6";
const P_DEFER = "00000000-0000-4000-8000-0000000000e7";
const MARK = "[마감 미룸 2/3] 미디어 처리가 오래 걸려 게시를 보내지 않고 다음 예약 실행으로 미뤘습니다.";

const RELEASE = (id: string, worker: string) => `update public.threads_posts
  set status='scheduled', dispatch_worker_id=null, dispatch_started_at=null, error_message=null
  where id='${id}' and user_id='${ADMIN}' and status='publishing' and dispatch_worker_id='${worker}' returning id`;
const SWEEP = (id: string, owner: string) => `update public.threads_posts
  set status='publish_unknown', error_message='게시 처리가 중간에 끊겨 결과를 확인하지 못했습니다.', dispatch_worker_id=null
  where id='${id}' and user_id='${owner}' and status='publishing' and updated_at < now() - interval '10 minutes' returning id`;

beforeAll(async () => {
  db = await freshDb();
  await exec(db, `insert into auth.users (id) values ('${ADMIN}'), ('${MEMBER}');
    insert into public.profiles (id,display_name,approval_status) values ('${ADMIN}','threads admin','approved'), ('${MEMBER}','member','approved')
      on conflict (id) do update set approval_status='approved';
    insert into public.role_assignments (user_id,role,granted_by) values ('${ADMIN}','admin','${ADMIN}');
    insert into public.distribution_channel_connections (id,owner_id,channel,provider_account_id,scopes,status,reauth_reason,expires_at,key_version)
      values ('${CONN}','${ADMIN}','threads','acct-1',array['threads_basic','threads_content_publish'],'connected',null,now()+interval '30 days',1),
             ('${DEAD_CONN}','${ADMIN}','threads','acct-2',array['threads_basic','threads_content_publish'],'reauth_required','provider_auth',now()+interval '30 days',1);`);
  await exec(db, `insert into public.threads_posts (id,user_id,content,status,connection_id,dispatch_worker_id,dispatch_started_at) values
    ('${P_MINE}','${ADMIN}','mine','publishing','${CONN}','threads-kit-A',now()),
    ('${P_OTHER_WORKER}','${ADMIN}','other','publishing','${CONN}','threads-kit-B',now()),
    ('${P_DEAD}','${ADMIN}','dead','publishing','${DEAD_CONN}','threads-kit-A',now()),
    ('${P_STUCK}','${ADMIN}','stuck','publishing','${CONN}','threads-kit-old',now()),
    ('${P_FRESH}','${ADMIN}','fresh','publishing','${CONN}','threads-kit-now',now());`);
  // 멈춘 글: updated_at을 11분 전으로(트리거가 update 때 now()로 바꾸므로 트리거를 잠시 끄고 맞춤)
  await exec(db, `alter table public.threads_posts disable trigger user;
    update public.threads_posts set updated_at = now() - interval '11 minutes' where id='${P_STUCK}';
    insert into public.threads_posts (id,user_id,content,status,updated_at) values ('${P_MEMBER_STUCK}','${MEMBER}','member stuck','publishing', now() - interval '11 minutes');
    alter table public.threads_posts enable trigger user;`);
});

afterAll(async () => { await db?.close?.(); });

describe("예약으로 되돌리기(마지막 게시를 보내지 않은 글)", () => {
  it("이 실행이 잡은 글은 scheduled로 돌아가고 일꾼 표시가 풀린다", async () => {
    const r = await run(db, "service_role", null, `${RELEASE(P_MINE, "threads-kit-A")}`);
    expect(r).toMatchObject({ ok: true, rows: [{ id: P_MINE }] });
  });

  it("다른 일꾼이 잡은 글은 바뀌지 않는다(0행)", async () => {
    expect(await run(db, "service_role", null, RELEASE(P_OTHER_WORKER, "threads-kit-A"))).toMatchObject({ ok: true, rows: [] });
  });

  it("연결이 죽은 글은 트리거가 거절 → 코드는 실패(failed)로 남긴다", async () => {
    expect(await run(db, "service_role", null, RELEASE(P_DEAD, "threads-kit-A"))).toMatchObject({ ok: false, code: "23514" });
  });

  it("되돌린 글은 다음 예약 실행이 다시 가져간다", async () => {
    const r = await run(db, "service_role", null, `with rel as (${RELEASE(P_MINE, "threads-kit-A")})
      select (select count(*) from rel)::int as released`);
    expect(r).toMatchObject({ ok: true, rows: [{ released: 1 }] });
    await exec(db, `alter table public.threads_posts disable trigger user;
      update public.threads_posts set status='scheduled', dispatch_worker_id=null, dispatch_started_at=null, scheduled_at=now()-interval '1 minute' where id='${P_MINE}';
      alter table public.threads_posts enable trigger user;`);
    const claim = await run(db, "service_role", null, `select post_id from public.kit_threads_claim_due_posts('threads-kit-next','${ADMIN}',10)`);
    expect(claim).toMatchObject({ ok: true, rows: [{ post_id: P_MINE }] });
  });
});

describe("멈춘 「게시 중」 정리", () => {
  it("10분 넘은 글은 publish_unknown으로 바뀐다", async () => {
    const r = await run(db, "service_role", null, `with s as (${SWEEP(P_STUCK, ADMIN)})
      select (select count(*) from s)::int as n, (select status from public.threads_posts where id='${P_STUCK}') as before`);
    expect(r).toMatchObject({ ok: true, rows: [{ n: 1 }] });
  });

  it("10분이 안 된 글은 그대로(0행)", async () => {
    expect(await run(db, "service_role", null, SWEEP(P_FRESH, ADMIN))).toMatchObject({ ok: true, rows: [] });
  });

  it("publish_unknown이 된 글은 예약 실행이 다시 잡지 않는다(다시 보내지 않음)", async () => {
    await exec(db, SWEEP(P_STUCK, ADMIN));
    const row = await db.query("select status, dispatch_worker_id from public.threads_posts where id=$1", [P_STUCK]);
    expect(row.rows).toEqual([{ status: "publish_unknown", dispatch_worker_id: null }]);
    await exec(db, `alter table public.threads_posts disable trigger user;
      update public.threads_posts set scheduled_at=now()-interval '1 minute' where id='${P_STUCK}';
      alter table public.threads_posts enable trigger user;`);
    const claim = await run(db, "service_role", null, `select post_id from public.kit_threads_claim_due_posts('threads-kit-x','${ADMIN}',10)`);
    expect((claim.rows as Array<{ post_id: string }>).map((r) => r.post_id)).not.toContain(P_STUCK);
  });

  it("관리자가 아닌 주인 글도 publish_unknown으로 정리된다(R2 3-2 트리거 수정 뒤, 옛 동작은 42501)", async () => {
    expect(await run(db, "service_role", null, SWEEP(P_MEMBER_STUCK, MEMBER))).toMatchObject({ ok: true, rows: [{ id: P_MEMBER_STUCK }] });
  });
});

describe("R1B: 마감 미룸 횟수 표시(DB 변경 없이 error_message)", () => {
  it("표시를 달고 예약으로 되돌리면 scheduled + 표시가 남고, claim 전 like 조회로 찾는다", async () => {
    await exec(db, `insert into public.threads_posts (id,user_id,content,status,connection_id,dispatch_worker_id,dispatch_started_at,scheduled_at)
      values ('${P_DEFER}','${ADMIN}','video','publishing','${CONN}','threads-kit-D',now(),now()-interval '1 minute');`);
    const rel = `update public.threads_posts set status='scheduled', dispatch_worker_id=null, dispatch_started_at=null, error_message='${MARK}'
      where id='${P_DEFER}' and user_id='${ADMIN}' and status='publishing' and dispatch_worker_id='threads-kit-D' returning id`;
    const r = await run(db, "service_role", null, `with rel as (${rel}) select (select count(*) from rel)::int as n`);
    expect(r).toMatchObject({ ok: true, rows: [{ n: 1 }] });
    await exec(db, rel);
    const found = await run(db, "service_role", null, `select id, error_message from public.threads_posts
      where status='scheduled' and error_message like '[마감 미룸 %' and user_id='${ADMIN}'`);
    expect(found).toMatchObject({ ok: true, rows: [{ id: P_DEFER, error_message: MARK }] });
  });

  it("claim은 error_message를 지운다 — 그래서 코드는 claim 전에 표시를 읽어 둔다", async () => {
    const claimed = await db.query(`select post_id from public.kit_threads_claim_due_posts('threads-kit-E','${ADMIN}',10)`);
    expect((claimed.rows as Array<{ post_id: string }>).map((x) => x.post_id)).toContain(P_DEFER);
    const after = await db.query("select status, error_message from public.threads_posts where id=$1", [P_DEFER]);
    expect(after.rows).toEqual([{ status: "publishing", error_message: null }]);
  });

  it("3번 넘으면 보통 실패로 끝냄: complete(false, 결과 모름 아님) → failed, 예약 claim에 다시 안 잡힘", async () => {
    await exec(db, `update public.threads_posts set status='publishing', dispatch_worker_id='threads-kit-F', dispatch_started_at=now() where id='${P_DEFER}'`);
    const done = await db.query(
      `select public.kit_threads_complete_post($1,$2,'threads-kit-F',false,null,null,'영상 처리가 오래 걸려 예약 실행 시간 안에 게시하지 못했습니다(3번 미룸).',false) as completed`,
      [ADMIN, P_DEFER],
    );
    expect(done.rows).toEqual([{ completed: true }]);
    const row = await db.query("select status, dispatch_worker_id from public.threads_posts where id=$1", [P_DEFER]);
    expect(row.rows).toEqual([{ status: "failed", dispatch_worker_id: null }]);
    const claim = await run(db, "service_role", null, `select post_id from public.kit_threads_claim_due_posts('threads-kit-G','${ADMIN}',10)`);
    expect((claim.rows as Array<{ post_id: string }>).map((x) => x.post_id)).not.toContain(P_DEFER);
  });
});
