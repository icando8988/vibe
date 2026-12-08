-- 쓰레드 지킴 트리거 되돌리기(한 트랜잭션, 멱등). BE-INSTA-PUBLISH-SAFETY R2 3-2, 2026-12-09
-- 12-04 migration(20261204150200_kit_threads_dispatch.sql)의 옛 함수 본문으로 글자 그대로 되돌린다.
-- 되돌리면 관리자 자격을 잃은 주인의 예약 글이 있을 때 claim이 다시 42501로 막힌다 — 그 점을 알고 실행한다.
-- 지문 대조: 새 것(7ed25c35)이면 되돌리고, 이미 옛 것(33274fb6)이면 건너뛰고, 그 밖이면 멈춘다.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $check$
declare
  v_md5 text;
begin
  select md5(p.prosrc) into v_md5 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'kit_threads_assert_post_connection';
  if v_md5 is null or v_md5 not in ('33274fb6407a03dbe237afa82d991026', '7ed25c358f68e6b04de3eff045c2c11a') then
    raise exception '쓰레드 지킴 트리거 되돌리기: 함수 본문이 예상과 다름(md5 %) — PRECHECK 확인', v_md5;
  end if;
end
$check$;
create or replace function public.kit_threads_assert_post_connection()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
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
select 'threads_guard_terminal_rolled_back' as result;
