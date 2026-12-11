-- 키트 쓰레드 실제 게시 시각(Claude-back, 2026-12-11, Codex-master msg_ca40fe7cb32e).
-- 최신콘텐츠는 확인 가능한 실제 발행 시각이 있는 글만 싣는다. threads_posts에는 게시 시각 칸이 없어 새로 둔다.
--   * 새로 게시되는 글부터: status가 published가 아닌 값에서 published로 바뀌는 순간 now()를 적는다.
--   * 칸은 트리거만 채운다: 넣을 때는 늘 비우고, 그 밖의 수정에서는 옛 값을 지킨다(본인 글 수정 권한으로 시각을 바꿀 수 없음).
--   * 기존 게시 글은 비어 있는 채로 둔다(임의 날짜를 넣지 않음 → 최신콘텐츠에서 빠짐).
-- 되돌리기: drop trigger threads_posts_published_at_stamp on public.threads_posts;
--          drop function public.threads_posts_published_at_stamp(); alter table public.threads_posts drop column published_at;

alter table public.threads_posts add column published_at timestamptz;

create or replace function public.threads_posts_published_at_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.published_at := null;
  elsif new.status = 'published' and old.status is distinct from 'published' then
    new.published_at := now();
  else
    new.published_at := old.published_at;
  end if;
  return new;
end;
$$;

revoke all on function public.threads_posts_published_at_stamp() from public, anon, authenticated, service_role;

create trigger threads_posts_published_at_stamp
  before insert or update on public.threads_posts
  for each row execute function public.threads_posts_published_at_stamp();
