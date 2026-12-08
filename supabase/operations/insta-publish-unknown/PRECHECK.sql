-- 인스타 게시 결과 모름 상태 — 적용 전·뒤 읽기 전용 확인(한 줄). BE-INSTA-PUBLISH-SAFETY R2, 2026-12-09
-- 아무것도 바꾸지 않는다.
-- 적용 전 기대값: status_values = draft,failed,published,publishing,scheduled, value_count 5, unknown_rows 0
-- 적용 뒤 기대값: status_values = draft,failed,publish_unknown,published,publishing,scheduled, value_count 6
-- status_values가 위 둘과 다르면 적용(migration 20261209120000)이 멈춘다 — 적용하지 말고 알리기.
-- stuck_publishing: 지금 6분 넘게 「게시 중」에 멈춘 글 수(배포 뒤 화면에서 「확인 뒤 다시 게시」 대상).
select
  (select string_agg(m[1], ',' order by m[1])
     from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') as m
    where c.conrelid = 'public.insta_posts'::regclass and c.conname = 'insta_posts_status_check') as status_values,
  (select count(*)
     from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') as m
    where c.conrelid = 'public.insta_posts'::regclass and c.conname = 'insta_posts_status_check') as value_count,
  (select count(*) from public.insta_posts where status = 'publish_unknown') as unknown_rows,
  (select count(*) from public.insta_posts where status = 'publishing' and updated_at < now() - interval '6 minutes') as stuck_publishing;
