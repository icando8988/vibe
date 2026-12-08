-- 인스타 게시 결과 모름 상태 되돌리기(한 트랜잭션, 멱등). BE-INSTA-PUBLISH-SAFETY R2, 2026-12-09
-- 반드시 R2 수정본을 먼저 되돌린 뒤 실행한다(수정본이 publish_unknown을 쓰는 동안 좁히면 기록이 실패한다).
-- insta_posts.status 허용 목록에서 'publish_unknown'만 뺀다. 그 상태의 글이 하나라도 있으면 멈춘다
--   (조용히 바꾸지 않음 — 인스타그램에서 확인한 뒤 published·failed로 직접 정리하고 다시 실행).
-- 값 목록 전체 대조: 정확히 새 6값이면 좁히고, 이미 옛 5값이면 건너뛰고, 그 밖이면 멈춘다.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $rollback$
declare
  v_def text;
  v_vals text[];
  v_unknown bigint;
  c_old constant text[] := array['draft','failed','published','publishing','scheduled'];
  c_new constant text[] := array['draft','failed','publish_unknown','published','publishing','scheduled'];
begin
  select pg_get_constraintdef(c.oid) into v_def from pg_constraint c
   where c.conrelid = 'public.insta_posts'::regclass and c.conname = 'insta_posts_status_check';
  if v_def is null then
    raise exception '인스타 결과 모름 되돌리기: insta_posts_status_check 제약이 없음 — PRECHECK 확인';
  end if;
  select array_agg(m[1] order by m[1]) into v_vals from regexp_matches(v_def, '''([^'']+)''', 'g') as m;
  if v_vals = c_old then
    raise notice '인스타 결과 모름 되돌리기: 이미 옛 목록(건너뜀)';
  elsif v_vals = c_new then
    select count(*) into v_unknown from public.insta_posts where status = 'publish_unknown';
    if v_unknown > 0 then
      raise exception '인스타 결과 모름 되돌리기: publish_unknown 글 %건이 남아 있음 — 인스타그램에서 확인해 정리한 뒤 다시 실행', v_unknown;
    end if;
    alter table public.insta_posts drop constraint insta_posts_status_check;
    alter table public.insta_posts add constraint insta_posts_status_check
      check (status = any (array['draft','scheduled','publishing','published','failed']::text[]));
    raise notice '인스타 결과 모름 되돌리기: status 제약 좁힘';
  else
    raise exception '인스타 결과 모름 되돌리기: status 제약 값 목록이 예상(6값 또는 5값)과 다름: % — PRECHECK 확인', v_vals;
  end if;
end
$rollback$;
commit;
select 'insta_publish_unknown_rolled_back' as result;
