-- 최신콘텐츠 공개 후보 읽기(Claude-back, 2026-12-11, Codex-master msg_54d6d076ff6e·msg_ca40fe7cb32e).
-- 계약: handoff/workspace/.ai/results/BE-LATEST-CONTENT-CONTRACT-20261211-CC-BACKEND-01.md
-- 허브 표는 service_role도 직접 읽을 수 없어(publish_hub 309~311행) 공개 후보 칸만 돌려주는 함수를 둔다. 쓰기 없음.
-- 채널 하나씩 부른다(한 채널 실패가 다른 채널을 막지 않게). 실행은 service_role만.
-- 돌려주는 것: 발행 상태 + 공개 주소 + 실제 발행(확인) 시각이 있고, 글 주인이 승인된 관리자이며, 원문이 보관되지 않은 글.
--   threads     허브 threads 대상 + 키트 threads_posts(published_at은 20261211190000 뒤 새 게시부터)
--   instagram   허브 instagram 대상 + 키트 insta_posts·cns_insta_posts
--   naver_blog  허브 naver_blog 대상만(키트 blog_posts는 네이버 주소 칸이 없고 published_at 기본값이 만든 시각)
--   tistory     허브 tistory 대상만(인계·복사 기록과 확장 작업 행만으로는 넣지 않음 — 대상이 published여야 함)
--   wordpress   키트 wba_posts published만(원격 글이 publish일 때만 published, draft 제외).
--               허브 wordpress 대상은 설정이 draft여도 published로 기록하고 원격 상태를 저장하지 않아 넣지 않는다.
-- 공개 승인·주소 호스트·시각 범위·겹침은 앱(src/server/public-feed/latest-content-core.ts)이 다시 판정한다.
-- 되돌리기: drop function public.latest_content_candidates(text, integer); drop function private.latest_content_admin(uuid);

create or replace function private.latest_content_admin(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null
     and exists (select 1 from public.role_assignments r where r.user_id = p_user and r.role = 'admin')
     and exists (select 1 from public.profiles p where p.id = p_user and p.approval_status = 'approved');
$$;
revoke all on function private.latest_content_admin(uuid) from public, anon, authenticated, service_role;

create or replace function public.latest_content_candidates(p_channel text, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_rows jsonb;
begin
  if p_channel is null or p_channel not in ('threads', 'instagram', 'naver_blog', 'tistory', 'wordpress') then
    raise exception 'latest_content_candidates: 채널 이름이 올바르지 않습니다.' using errcode = '22023';
  end if;

  with hub as (
    select 'hub'::text as source, t.id::text as ref, t.external_url as url, t.published_at as at,
           i.title as title,
           left(coalesce(nullif(btrim(i.summary), ''), public.publish_hub_html_to_text(i.body_html)), 2000) as text,
           null::text as site
      from public.publish_hub_targets t
      join public.publish_hub_items i on i.id = t.item_id
     where t.platform = p_channel and p_channel <> 'wordpress'
       and t.status = 'published' and t.external_url is not null and t.published_at is not null
       and i.archived_at is null and private.latest_content_admin(i.created_by)
     order by t.published_at desc
     limit v_limit
  ), kit_threads as (
    select 'kit'::text, p.id::text, p.threads_permalink, p.published_at, null::text, left(p.content, 2000), null::text
      from public.threads_posts p
     where p_channel = 'threads' and p.status = 'published' and p.threads_post_id is not null
       and p.threads_permalink is not null and p.published_at is not null and private.latest_content_admin(p.user_id)
     order by p.published_at desc
     limit v_limit
  ), kit_insta as (
    select 'kit'::text, 'p:' || p.id::text, p.ig_permalink, p.published_at, null::text, left(p.caption, 2000), null::text
      from public.insta_posts p
     where p_channel = 'instagram' and p.status = 'published' and p.ig_permalink is not null
       and p.published_at is not null and private.latest_content_admin(p.user_id)
     order by p.published_at desc
     limit v_limit
  ), kit_cards as (
    select 'kit'::text, 'c:' || p.id::text, p.permalink, p.published_at, p.title, left(p.caption, 2000), null::text
      from public.cns_insta_posts p
     where p_channel = 'instagram' and p.status = 'published' and p.permalink is not null
       and p.published_at is not null and private.latest_content_admin(p.user_id)
     order by p.published_at desc
     limit v_limit
  ), kit_wp as (
    select 'kit'::text, p.id::text, p.remote_url, p.published_at, p.title,
           left(coalesce(nullif(btrim(p.excerpt), ''), public.publish_hub_html_to_text(p.html)), 2000), p.blog_ref
      from public.wba_posts p
     where p_channel = 'wordpress' and p.platform = 'wordpress' and p.status = 'published'
       and p.remote_url is not null and p.published_at is not null and private.latest_content_admin(p.user_id)
     order by p.published_at desc
     limit v_limit
  ), alls as (
    select * from hub
    union all select * from kit_threads
    union all select * from kit_insta
    union all select * from kit_cards
    union all select * from kit_wp
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'source', a.source, 'ref', a.ref, 'url', a.url, 'published_at', a.at,
           'title', a.title, 'text', a.text, 'site', a.site) order by a.at desc, a.ref), '[]'::jsonb)
    into v_rows
    from (select * from alls order by at desc, ref limit v_limit) a;
  return v_rows;
end;
$$;

revoke all on function public.latest_content_candidates(text, integer) from public, anon, authenticated;
grant execute on function public.latest_content_candidates(text, integer) to service_role;
