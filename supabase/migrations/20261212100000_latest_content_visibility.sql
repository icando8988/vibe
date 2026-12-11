-- 최신콘텐츠 자동 노출 + 노출 중지(Claude-back, 2026-12-12, R4).
-- 근거: 주인님 결정(12-11) "포스팅 완료되면 자동 노출이 기본" + "노출을 원하지 않은 경우 노출 중지 버튼",
--       Codex-master msg_f83eecac865e·msg_058ed3ae5818·msg_5c61d796a66c·msg_0cce2538e2fa.
-- 계약: handoff/workspace/.ai/results/BE-LATEST-CONTENT-R4-CONTRACT-20261212-CC-BACKEND-01.md
--
-- 이 파일이 하는 일(20261211190100 다음에 적용)
--  1) private.latest_content_hidden: 노출 중지한 글(채널·출처·원본 id, 중지 때 주소). 행이 있으면 공개에서 뺀다.
--     같은 채널에서 주소 열쇠(private.latest_content_url_key, 앱 normalizedUrl과 같은 규칙)가 같은 다른 행(허브·키트 겹침)도 함께 뺀다.
--  2) private.latest_content_visibility_events: 중지·다시 노출 감사(추가만).
--  3) private.latest_content_rows: 공개 자격 판정 한 곳(20261211190100 조건 그대로) + 중지 여부.
--     중지 거르기는 정렬·상한(limit) 앞에서 한다 → 중지 글이 아무리 많아도 공개 상한을 차지하지 않는다.
--  4) public.latest_content_candidates: 같은 이름·같은 모양으로 바꿔 씀(중지 글 제외). 실행은 service_role만 그대로.
--  5) public.latest_content_admin_list / latest_content_admin_set_hidden: 승인된 관리자만(authenticated + private.is_distribution_admin).
-- 쓰레드 게시 시각 칸·트리거(20261211190000)와 private.latest_content_admin은 그대로 쓴다.
-- 되돌리기(ROLLBACK.sql이 같은 순서로 한다, 중지 기록·감사는 사라짐):
-- drop function public.latest_content_admin_set_hidden(text, text, text, boolean);
-- drop function public.latest_content_admin_list(text, text, integer);
-- drop function private.latest_content_rows(text, text, integer, integer, text, text);
-- drop function private.latest_content_is_hidden(text, text, text, text);
-- drop function private.latest_content_assert_admin();
-- drop table private.latest_content_visibility_events;
-- drop function private.latest_content_events_guard();
-- drop table private.latest_content_hidden;
-- drop function private.latest_content_url_key(text);
-- (그다음 20261211190100의 latest_content_candidates 본문을 다시 적용)

-- ---------------------------------------------------------------------
-- 1. 표
-- ---------------------------------------------------------------------
-- 겹침 판단용 주소 열쇠: 앱 normalizedUrl(latest-content-core.ts)과 같은 규칙.
-- 호스트 소문자·기본 포트 443 뺌, 조각(#) 뺌, 경로 비면 '/', 경로 끝 빗금 하나 뺌, 빈 '?' 뺌.
-- 앱은 이 열쇠가 같은 행을 공개 id 하나로 합치므로, 중지·다시 노출도 같은 열쇠로 묶어야 다른 표기 행이 되살아나지 않는다
-- (Codex-test TEST-BE-LATEST-CONTENT-R4-3D8E999F: 끝 빗금·조각만 다른 허브·키트 행).
create or replace function private.latest_content_url_key(p_url text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when s.m is null then p_url
    else 'https://' || regexp_replace(lower(s.m[1]), ':443$', '')
      || case when s.m[2] = '' then '/' when char_length(s.m[2]) > 1 then regexp_replace(s.m[2], '/$', '') else s.m[2] end
      || case when coalesce(s.m[3], '?') = '?' then '' else s.m[3] end
  end
  from (select regexp_match(p_url, '^[Hh][Tt][Tt][Pp][Ss]://([^/?#]*)([^?#]*)(\?[^#]*)?') as m) s;
$$;

create table private.latest_content_hidden (
  channel    text not null check (channel in ('threads', 'instagram', 'naver_blog', 'tistory', 'wordpress')),
  source     text not null check (source in ('hub', 'kit')),
  ref        text not null check (char_length(ref) between 1 and 80),
  url        text not null check (char_length(url) between 1 and 2048),
  url_key    text generated always as (private.latest_content_url_key(url)) stored,
  hidden_by  uuid not null,
  hidden_at  timestamptz not null default now(),
  primary key (channel, source, ref)
);
create index latest_content_hidden_url on private.latest_content_hidden (channel, url_key);

create table private.latest_content_visibility_events (
  id          bigint generated always as identity primary key,
  action      text not null check (action in ('hide', 'show')),
  channel     text not null,
  source      text not null,
  ref         text not null,
  url         text,
  actor_id    uuid not null,
  created_at  timestamptz not null default now()
);

alter table private.latest_content_hidden enable row level security;
alter table private.latest_content_visibility_events enable row level security;
revoke all on table private.latest_content_hidden from public, anon, authenticated, service_role;
revoke all on table private.latest_content_visibility_events from public, anon, authenticated, service_role;
revoke all on sequence private.latest_content_visibility_events_id_seq from public, anon, authenticated, service_role;

-- 감사는 추가만.
create or replace function private.latest_content_events_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'LATEST_CONTENT_EVENTS_APPEND_ONLY: %', tg_op using errcode = 'insufficient_privilege';
end $$;
create trigger latest_content_events_append_only before update or delete on private.latest_content_visibility_events
  for each row execute function private.latest_content_events_guard();
create trigger latest_content_events_no_truncate before truncate on private.latest_content_visibility_events
  for each statement execute function private.latest_content_events_guard();

-- ---------------------------------------------------------------------
-- 2. 내부 helper(실행 권한 없음)
-- ---------------------------------------------------------------------
create or replace function private.latest_content_is_hidden(p_channel text, p_source text, p_ref text, p_url text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- 두 조건을 나눠 각각 기본 키·(channel, url_key) 색인을 타게 하고, 열쇠는 한 번만 계산한다(스칼라 부분 질의).
  select exists (
           select 1 from private.latest_content_hidden h
            where h.channel = p_channel and h.source = p_source and h.ref = p_ref)
      or exists (
           select 1 from private.latest_content_hidden h
            where h.channel = p_channel and h.url_key = (select private.latest_content_url_key(p_url)));
$$;

create or replace function private.latest_content_assert_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := (select auth.uid());
begin
  if not coalesce(v_uid is not null and private.is_distribution_admin(), false) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return v_uid;
end $$;

-- 공개 자격(20261211190100과 같은 조건) + 중지 여부. p_mode: public(중지 제외) | all | hidden(중지만).
-- 거르기 → 정렬 → offset·limit 순서. p_limit null = 전부. p_ref가 있으면 그 한 글만(p_source와 함께).
-- 글 본문 변환(publish_hub_html_to_text)은 상한 뒤 남은 행에만 한다.
create or replace function private.latest_content_rows(
  p_channel text, p_mode text, p_limit integer, p_offset integer, p_source text, p_ref text)
returns table (source text, ref text, url text, at timestamptz, title text, body text, site text, hidden boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- plpgsql: 본문 속 키트·허브 표를 만들 때가 아니라 부를 때 확인한다(20261211190100과 같음, 적용 순서 독립).
  return query
  with hub as (
    select 'hub'::text as source, t.id::text as ref, t.external_url as url, t.published_at as at,
           i.title as title, i.summary as summary, i.body_html as html, null::text as site
      from public.publish_hub_targets t
      join public.publish_hub_items i on i.id = t.item_id
     where t.platform = p_channel and p_channel <> 'wordpress'
       and t.status = 'published' and t.external_url is not null and t.published_at is not null
       and i.archived_at is null and private.latest_content_admin(i.created_by)
       and (p_ref is null or (p_source = 'hub' and t.id::text = p_ref))
  ), kit_threads as (
    select 'kit'::text, p.id::text, p.threads_permalink, p.published_at, null::text, p.content, null::text, null::text
      from public.threads_posts p
     where p_channel = 'threads' and p.status = 'published' and p.threads_post_id is not null
       and p.threads_permalink is not null and p.published_at is not null and private.latest_content_admin(p.user_id)
       and (p_ref is null or (p_source = 'kit' and p.id::text = p_ref))
  ), kit_insta as (
    select 'kit'::text, 'p:' || p.id::text, p.ig_permalink, p.published_at, null::text, p.caption, null::text, null::text
      from public.insta_posts p
     where p_channel = 'instagram' and p.status = 'published' and p.ig_permalink is not null
       and p.published_at is not null and private.latest_content_admin(p.user_id)
       and (p_ref is null or (p_source = 'kit' and 'p:' || p.id::text = p_ref))
  ), kit_cards as (
    select 'kit'::text, 'c:' || p.id::text, p.permalink, p.published_at, p.title, p.caption, null::text, null::text
      from public.cns_insta_posts p
     where p_channel = 'instagram' and p.status = 'published' and p.permalink is not null
       and p.published_at is not null and private.latest_content_admin(p.user_id)
       and (p_ref is null or (p_source = 'kit' and 'c:' || p.id::text = p_ref))
  ), kit_wp as (
    select 'kit'::text, p.id::text, p.remote_url, p.published_at, p.title, p.excerpt, p.html, p.blog_ref
      from public.wba_posts p
     where p_channel = 'wordpress' and p.platform = 'wordpress' and p.status = 'published'
       and p.remote_url is not null and p.published_at is not null and private.latest_content_admin(p.user_id)
       and (p_ref is null or (p_source = 'kit' and p.id::text = p_ref))
  ), alls as (
    select * from hub
    union all select * from kit_threads
    union all select * from kit_insta
    union all select * from kit_cards
    union all select * from kit_wp
  ), flagged as (
    select a.*, private.latest_content_is_hidden(p_channel, a.source, a.ref, a.url) as hidden from alls a
  ), picked as (
    select f.* from flagged f
     where p_mode = 'all' or f.hidden = (p_mode = 'hidden')
     order by f.at desc, f.source, f.ref
     limit p_limit offset greatest(coalesce(p_offset, 0), 0)
  )
  select k.source, k.ref, k.url, k.at, k.title,
         left(coalesce(nullif(btrim(k.summary), ''),
                       case when k.html is null then null else public.publish_hub_html_to_text(k.html) end), 2000),
         k.site, k.hidden
    from picked k
   order by k.at desc, k.source, k.ref;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. 공개 후보(같은 이름·같은 돌려주는 모양, 중지 글 제외)
-- ---------------------------------------------------------------------
create or replace function public.latest_content_candidates(p_channel text, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
begin
  if p_channel is null or p_channel not in ('threads', 'instagram', 'naver_blog', 'tistory', 'wordpress') then
    raise exception 'latest_content_candidates: 채널 이름이 올바르지 않습니다.' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'source', r.source, 'ref', r.ref, 'url', r.url, 'published_at', r.at,
             'title', r.title, 'text', r.body, 'site', r.site) order by r.at desc, r.source, r.ref)
      from private.latest_content_rows(p_channel, 'public', v_limit, 0, null, null) r), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. 관리자 함수
-- ---------------------------------------------------------------------
-- 목록. p_mode: overview(최신 30 ∪ 공개 중 최신 30 ∪ 중지 앞 500) | counts(수만) | hidden_page(중지 글 p_hidden_offset부터 500).
-- 돌려주는 것: {shown, hidden, items:[{source, ref, url, published_at, title, text, site, hidden}]}. 수는 채널 전체.
create or replace function public.latest_content_admin_list(p_channel text, p_mode text, p_hidden_offset integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.latest_content_assert_admin();
  v_shown bigint;
  v_hidden bigint;
  v_items jsonb;
begin
  if p_channel is null or p_channel not in ('threads', 'instagram', 'naver_blog', 'tistory', 'wordpress')
     or p_mode is null or p_mode not in ('overview', 'counts', 'hidden_page')
     or (p_mode = 'hidden_page' and (p_hidden_offset is null or p_hidden_offset < 0)) then
    raise exception 'INVALID' using errcode = '22023';
  end if;
  select count(*) filter (where not r.hidden), count(*) filter (where r.hidden)
    into v_shown, v_hidden
    from private.latest_content_rows(p_channel, 'all', null, 0, null, null) r;

  select coalesce(jsonb_agg(jsonb_build_object(
           'source', x.source, 'ref', x.ref, 'url', x.url, 'published_at', x.at,
           'title', x.title, 'text', x.body, 'site', x.site, 'hidden', x.hidden) order by x.at desc, x.source, x.ref), '[]'::jsonb)
    into v_items
    from (
      select * from private.latest_content_rows(p_channel, 'all', 30, 0, null, null) where p_mode = 'overview'
      union
      -- 최신 글이 모두 중지돼도 지금 공개 중인 글(공개 상한 12 이상)을 늘 볼 수 있게
      select * from private.latest_content_rows(p_channel, 'public', 30, 0, null, null) where p_mode = 'overview'
      union
      select * from private.latest_content_rows(p_channel, 'hidden', 500, 0, null, null) where p_mode = 'overview'
      union
      select * from private.latest_content_rows(p_channel, 'hidden', 500, p_hidden_offset, null, null) where p_mode = 'hidden_page'
    ) x;
  return jsonb_build_object('shown', v_shown, 'hidden', v_hidden, 'items', v_items);
end;
$$;

-- 노출 중지(p_hidden true)·다시 노출(false). 돌려주는 것: {changed, hidden}.
-- 중지는 지금 공개 자격이 있는 글만(없으면 NOT_FOUND). 다시 노출은 그 글의 중지 행과, 같은 채널에서 지금 주소가 같은 중지 행을 지운다.
create or replace function public.latest_content_admin_set_hidden(p_channel text, p_source text, p_ref text, p_hidden boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.latest_content_assert_admin();
  v_url text;
  v_n integer;
begin
  if p_channel is null or p_channel not in ('threads', 'instagram', 'naver_blog', 'tistory', 'wordpress')
     or p_source is null or p_source not in ('hub', 'kit')
     or p_ref is null or char_length(p_ref) not between 1 and 80 or p_hidden is null then
    raise exception 'INVALID' using errcode = '22023';
  end if;
  select r.url into v_url from private.latest_content_rows(p_channel, 'all', 1, 0, p_source, p_ref) r;

  if p_hidden then
    if v_url is null then
      raise exception 'NOT_FOUND' using errcode = 'P0002';
    end if;
    insert into private.latest_content_hidden (channel, source, ref, url, hidden_by)
    values (p_channel, p_source, p_ref, v_url, v_actor)
    on conflict (channel, source, ref) do nothing;
    get diagnostics v_n = row_count;
  else
    delete from private.latest_content_hidden h
     where h.channel = p_channel
       and ((h.source = p_source and h.ref = p_ref)
            or (v_url is not null and h.url_key = (select private.latest_content_url_key(v_url))));
    get diagnostics v_n = row_count;
  end if;

  if v_n > 0 then
    insert into private.latest_content_visibility_events (action, channel, source, ref, url, actor_id)
    values (case when p_hidden then 'hide' else 'show' end, p_channel, p_source, p_ref, v_url, v_actor);
  end if;
  return jsonb_build_object('changed', v_n > 0, 'hidden', p_hidden);
end;
$$;

-- ---------------------------------------------------------------------
-- 5. 권한
-- ---------------------------------------------------------------------
revoke all on function private.latest_content_events_guard() from public, anon, authenticated, service_role;
revoke all on function private.latest_content_url_key(text) from public, anon, authenticated, service_role;
revoke all on function private.latest_content_is_hidden(text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function private.latest_content_assert_admin() from public, anon, authenticated, service_role;
revoke all on function private.latest_content_rows(text, text, integer, integer, text, text) from public, anon, authenticated, service_role;
revoke all on function public.latest_content_candidates(text, integer) from public, anon, authenticated;
grant execute on function public.latest_content_candidates(text, integer) to service_role;
revoke all on function public.latest_content_admin_list(text, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.latest_content_admin_set_hidden(text, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.latest_content_admin_list(text, text, integer) to authenticated;
grant execute on function public.latest_content_admin_set_hidden(text, text, text, boolean) to authenticated;
