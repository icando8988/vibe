-- =====================================================================
-- 워드프레스 키트에 구글 블로거 되살리기(Claude-back, 2026-12-12, BE-KIT-BLOGGER-RESTORE)
-- 근거: 주인님 "여기에 구글 블로거 추가해" + "원본에 있는 기능인데 뺐네" + "1~7승인"(12-12).
-- 원본 WP_Blogger_Auto_Kit v1.01의 블로거 경로(구글 OAuth·블로그 고르기·초안/발행/예약)를 사이트 방식으로 붙인다.
--  - 구글 연결(토큰)은 20261212130000_member_channel_accounts.sql의 계정별 채널 연결 표(channel='blogger')에 암호화 봉투로.
--  - 게시 스위치 scope 'blogger'를 더한다. 처음엔 꺼짐. 켜기는 주인님 승인 뒤 관리자 화면에서(전역 + blogger 둘 다 켜야 보냄).
--  - wba_posts.platform이 'blogger'도 받는다.
-- 앞선 조건이 예상과 다르면 아무것도 바꾸지 않고 멈춘다.
--
-- 되돌리기(blogger 글 행이 없을 때만):
-- alter table public.wba_posts drop constraint wba_posts_platform_check;
-- alter table public.wba_posts add constraint wba_posts_platform_check check (platform = 'wordpress');
-- 스위치 함수 세 개는 20261209220000_publish_hub.sql 판으로 다시 정의, blogger 스위치 행·이벤트 지우고 scope 제약을 여섯 값으로.
-- =====================================================================

do $guard$
declare
  v_scopes text[];
  v_events text[];
  v_posts text;
begin
  if to_regclass('public.wba_posts') is null or to_regclass('public.member_channel_accounts') is null
     or to_regprocedure('public.publish_hub_live_gate(text)') is null then
    raise exception '블로거 멈춤: 워드프레스 키트 표·계정별 연결 표·게시 스위치 함수가 필요합니다.' using errcode = 'check_violation';
  end if;
  select array_agg(m[1] order by m[1] collate "C") into v_scopes
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
  where c.conrelid = 'public.distribution_runtime_controls'::regclass and c.conname = 'distribution_runtime_controls_scope_check';
  select array_agg(m[1] order by m[1] collate "C") into v_events
  from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') m
  where c.conrelid = 'public.distribution_runtime_control_events'::regclass and c.conname = 'distribution_runtime_control_events_scope_check';
  if v_scopes is distinct from array['blog', 'global', 'instagram', 'threads', 'tistory', 'wordpress']::text[]
     or v_events is distinct from array['blog', 'global', 'instagram', 'threads', 'tistory', 'wordpress']::text[]
     or exists (select 1 from public.distribution_runtime_controls c where c.scope = 'blogger') then
    raise exception '블로거 멈춤: 게시 스위치 scope 목록이 예상(여섯 값)과 다릅니다.' using errcode = 'check_violation';
  end if;
  select pg_get_constraintdef(c.oid) into v_posts from pg_constraint c
  where c.conrelid = 'public.wba_posts'::regclass and c.conname = 'wba_posts_platform_check';
  if v_posts is distinct from 'CHECK ((platform = ''wordpress''::text))' then
    raise exception '블로거 멈춤: wba_posts 플랫폼 제약이 예상과 다릅니다: %', v_posts using errcode = 'check_violation';
  end if;
end;
$guard$;

-- 1) 게시 스위치 scope + blogger(꺼짐)
alter table public.distribution_runtime_controls drop constraint distribution_runtime_controls_scope_check;
alter table public.distribution_runtime_controls add constraint distribution_runtime_controls_scope_check
  check (scope in ('global', 'blog', 'threads', 'instagram', 'wordpress', 'tistory', 'blogger'));
alter table public.distribution_runtime_control_events drop constraint distribution_runtime_control_events_scope_check;
alter table public.distribution_runtime_control_events add constraint distribution_runtime_control_events_scope_check
  check (scope in ('global', 'blog', 'threads', 'instagram', 'wordpress', 'tistory', 'blogger'));

alter table public.distribution_runtime_controls disable trigger distribution_runtime_controls_guard_row;
insert into public.distribution_runtime_controls (scope, reason) values ('blogger', 'initial: closed');
alter table public.distribution_runtime_controls enable trigger distribution_runtime_controls_guard_row;

create or replace function public.distribution_set_live_control(
  p_actor_id uuid,
  p_scope text,
  p_enabled boolean,
  p_expected_version integer,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.distribution_runtime_controls;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_scope is null or p_scope not in ('global', 'blog', 'threads', 'instagram', 'wordpress', 'tistory', 'blogger') then
    raise exception 'unknown runtime control scope' using errcode = 'invalid_parameter_value';
  end if;
  if p_enabled is null or v_reason is null then
    raise exception 'enabled and reason are required' using errcode = 'invalid_parameter_value';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'reason too long' using errcode = 'invalid_parameter_value';
  end if;

  select * into v_row from public.distribution_runtime_controls c where c.scope = p_scope for update;
  if not found then
    raise exception 'runtime control row missing' using errcode = 'no_data_found';
  end if;

  if v_row.live_enabled = p_enabled then
    return jsonb_build_object('scope', v_row.scope, 'live_enabled', v_row.live_enabled, 'version', v_row.version, 'changed', false);
  end if;
  if p_expected_version is null or p_expected_version <> v_row.version then
    raise exception 'VERSION_CONFLICT: runtime control version changed' using errcode = 'serialization_failure';
  end if;

  perform pg_catalog.set_config('distribution.runtime_control_write', '1', true);
  update public.distribution_runtime_controls
     set live_enabled = p_enabled,
         reason = v_reason,
         version = v_row.version + 1,
         updated_by = p_actor_id,
         updated_at = now()
   where scope = p_scope;
  insert into public.distribution_runtime_control_events (scope, from_enabled, to_enabled, from_version, to_version, reason, actor_id)
  values (p_scope, v_row.live_enabled, p_enabled, v_row.version, v_row.version + 1, v_reason, p_actor_id);
  perform pg_catalog.set_config('distribution.runtime_control_write', '', true);

  return jsonb_build_object('scope', p_scope, 'live_enabled', p_enabled, 'version', v_row.version + 1, 'changed', true);
end;
$$;

create or replace function public.distribution_get_hub_live_controls(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'scope', c.scope, 'live_enabled', c.live_enabled, 'version', c.version,
             'reason', c.reason, 'updated_by', c.updated_by, 'updated_at', c.updated_at)
           order by array_position(array['global', 'wordpress', 'tistory', 'blogger'], c.scope))
    from public.distribution_runtime_controls c
    where c.scope in ('global', 'wordpress', 'tistory', 'blogger')
  ), '[]'::jsonb);
end;
$$;

create or replace function public.publish_hub_live_gate(p_platform text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select g.live_enabled and c.live_enabled
    from public.distribution_runtime_controls c
    join public.distribution_runtime_controls g on g.scope = 'global'
    where c.scope = case p_platform
                      when 'naver_blog' then 'blog'
                      when 'wordpress' then 'wordpress'
                      when 'tistory' then 'tistory'
                      when 'instagram' then 'instagram'
                      when 'threads' then 'threads'
                      when 'blogger' then 'blogger'
                    end
  ), false);
$$;

-- 2) 키트 글 표가 블로거 글도 받는다
alter table public.wba_posts drop constraint wba_posts_platform_check;
alter table public.wba_posts add constraint wba_posts_platform_check check (platform in ('wordpress', 'blogger'));
