-- 쓰레드 키트 글 지킴 트리거: 게시를 보내지 않는 끝 상태로 바꿀 때는 관리자 확인을 건너뛴다
-- (BE-INSTA-PUBLISH-SAFETY R2의 3-2, Claude-test R1 검수 관찰, Claude-master msg_bff329a057c8, 2026-12-09)
-- 문제(12-04부터): threads_posts_connection_guard 트리거가 상태가 바뀔 때마다 글 주인이 승인된 관리자인지 확인한다.
--   예약 claim 함수(kit_threads_claim_due_posts)는 관리자 자격을 잃은 주인의 예약 글을 failed로 바꾸려 하는데,
--   그 update가 이 확인에 걸려 42501로 claim 전체가 실패한다 → 그런 글이 하나라도 있으면 모든 사람의 쓰레드 예약 게시가 매분 막힌다.
--   R1의 멈춘 「게시 중」 정리(publish_unknown)도 같은 이유로 그 주인 글을 바꾸지 못한다.
-- 바꾸는 것: UPDATE이면서 주인(user_id)·연결(connection_id)이 그대로이고 새 상태가 failed·publish_unknown(게시를 보내지 않는 끝 상태)이면
--   관리자 확인 없이 통과. 그 밖(INSERT, 주인·연결 변경, scheduled·publishing·published·draft로 바꾸기)은 예전과 똑같이 확인한다.
--   예약으로 되돌리기·게시 시작은 여전히 관리자만 가능하므로 자격 없는 주인의 글이 보내지는 길은 생기지 않는다.
-- 한 트랜잭션·멱등. 운영 함수 본문 지문(md5)이 옛 것(12-04 migration)이나 이 새 것이 아니면 멈춘다(모르는 수정을 덮어쓰지 않음).
-- 순서: R2 SQL 묶음(인스타 결과 모름 20261209120000과 함께) 먼저 → R2 수정본 배포. 되돌리기는 supabase/operations/threads-guard-terminal/ROLLBACK.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare
  v_md5 text;
begin
  select md5(p.prosrc) into v_md5 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'kit_threads_assert_post_connection';
  if v_md5 is null then
    raise exception '쓰레드 지킴 트리거 적용: kit_threads_assert_post_connection 함수가 없음 — PRECHECK 확인';
  end if;
  if v_md5 not in ('33274fb6407a03dbe237afa82d991026', '7ed25c358f68e6b04de3eff045c2c11a') then
    raise exception '쓰레드 지킴 트리거 적용: 함수 본문이 예상(12-04 옛 것 또는 이 새 것)과 다름(md5 %) — PRECHECK 확인', v_md5;
  end if;
end
$check$;
create or replace function public.kit_threads_assert_post_connection()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- 게시를 보내지 않는 끝 상태(failed·publish_unknown)로만 바꾸고 주인·연결은 그대로면 관리자 확인을 건너뛴다(claim 42501 막힘 해소).
  if tg_op = 'UPDATE' and new.status in ('failed', 'publish_unknown')
     and new.user_id is not distinct from old.user_id and new.connection_id is not distinct from old.connection_id then
    return new;
  end if;
  perform public.distribution_assert_admin_actor(new.user_id);
  if new.status = 'scheduled' then
    if new.connection_id is null or not exists (
      select 1 from public.distribution_channel_connections c
      where c.id=new.connection_id and c.owner_id=new.user_id and c.channel='threads' and c.status='connected'
        and c.expires_at > now() and c.scopes @> array['threads_basic','threads_content_publish']::text[]
    ) then
      raise exception 'scheduled Threads post requires an active owned connection' using errcode='check_violation';
    end if;
  end if;
  return new;
end;
$$;
commit;
