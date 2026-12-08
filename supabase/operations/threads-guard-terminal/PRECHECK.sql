-- 쓰레드 지킴 트리거(끝 상태는 관리자 확인 건너뜀) — 적용 전·뒤 읽기 전용 확인(한 줄). BE-INSTA-PUBLISH-SAFETY R2 3-2, 2026-12-09
-- 아무것도 바꾸지 않는다.
-- fn_md5: 적용 전 33274fb6407a03dbe237afa82d991026(12-04), 적용 뒤 7ed25c358f68e6b04de3eff045c2c11a. 둘 다 아니면 적용이 멈춘다 — 적용하지 말고 알리기.
-- trigger_on: 1이어야 함(threads_posts_connection_guard).
-- blocked_due: 지금 claim을 막고 있을 수 있는 글 수(관리자 자격 없는 주인의, 시각이 지난 예약 글). 1 이상이면 적용 뒤 첫 예약 실행에서 failed로 정리된다.
-- stuck_non_admin: 관리자 자격 없는 주인의, 10분 넘게 멈춘 「게시 중」 글 수(적용 뒤 멈춘 글 정리가 publish_unknown으로 바꿈).
select
  (select md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'kit_threads_assert_post_connection') as fn_md5,
  (select count(*) from pg_trigger t where t.tgrelid = 'public.threads_posts'::regclass and t.tgname = 'threads_posts_connection_guard' and not t.tgisinternal) as trigger_on,
  (select count(*) from public.threads_posts tp
    where tp.status = 'scheduled' and tp.scheduled_at <= now() and tp.connection_id is not null
      and not exists (select 1 from public.profiles p join public.role_assignments r on r.user_id = p.id
                      where p.id = tp.user_id and p.approval_status = 'approved' and r.role = 'admin')) as blocked_due,
  (select count(*) from public.threads_posts tp
    where tp.status = 'publishing' and tp.updated_at < now() - interval '10 minutes'
      and not exists (select 1 from public.profiles p join public.role_assignments r on r.user_id = p.id
                      where p.id = tp.user_id and p.approval_status = 'approved' and r.role = 'admin')) as stuck_non_admin;
