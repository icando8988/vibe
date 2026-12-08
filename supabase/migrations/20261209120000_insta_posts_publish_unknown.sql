-- 인스타 키트 게시 결과 모름 상태(BE-INSTA-PUBLISH-SAFETY R2, Claude-master msg_de66f7ff0b21, 2026-12-09)
-- insta_posts.status 허용 목록에 'publish_unknown'만 더한다(쓰레드 키트 threads_posts와 같은 이름·뜻).
-- 뜻: 마지막 게시(media_publish)가 끊김·시간 초과·5xx로 끝나 게시됐는지 알 수 없음 → 예약 실행이 다시 보내지 않고,
--     관리자가 인스타그램에서 확인한 뒤 「안 올라감 확인 — 다시 게시」로만 한 번 다시 보낸다.
-- 한 트랜잭션·멱등. 기존 행 변경·삭제 없음(넓히기만). 옛 정의의 값 목록 전체(정렬)를 대조해
--   정확히 옛 5값이면 넓히고, 이미 새 6값이면 건너뛰고, 그 밖이면 멈춘다(모르는 값을 조용히 지우지 않음).
-- 순서: 이 SQL을 먼저(DB 먼저) → R2 수정본 배포. 되돌리기는 supabase/operations/insta-publish-unknown/ROLLBACK.sql.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
do $apply$
declare
  v_def text;
  v_vals text[];
  c_old constant text[] := array['draft','failed','published','publishing','scheduled'];
  c_new constant text[] := array['draft','failed','publish_unknown','published','publishing','scheduled'];
begin
  select pg_get_constraintdef(c.oid) into v_def from pg_constraint c
   where c.conrelid = 'public.insta_posts'::regclass and c.conname = 'insta_posts_status_check';
  if v_def is null then
    raise exception '인스타 결과 모름 적용: insta_posts_status_check 제약이 없음 — PRECHECK 확인';
  end if;
  select array_agg(m[1] order by m[1]) into v_vals from regexp_matches(v_def, '''([^'']+)''', 'g') as m;
  if v_vals = c_new then
    raise notice '인스타 결과 모름 적용: 이미 넓혀져 있음(건너뜀)';
  elsif v_vals = c_old then
    alter table public.insta_posts drop constraint insta_posts_status_check;
    alter table public.insta_posts add constraint insta_posts_status_check
      check (status = any (array['draft','scheduled','publishing','publish_unknown','published','failed']::text[]));
    raise notice '인스타 결과 모름 적용: status 제약 넓힘';
  else
    raise exception '인스타 결과 모름 적용: status 제약 값 목록이 예상(5값 또는 적용 뒤 6값)과 다름: % — PRECHECK 확인', v_vals;
  end if;
end
$apply$;
commit;
