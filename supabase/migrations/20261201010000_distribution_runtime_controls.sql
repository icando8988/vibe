-- D2-a 운영 스위치(LIVE-GATE-DESIGN-D2-20261130-CC-BACKEND-01 §4, Codex-master 결정 msg_2aacff63089f 2026-12-01)
--
-- 결정: 운영에서 이미 승인된 공동 관리자(approved admin)가 전역/채널 설정을 바꿀 수 있다.
--       서버에서 승인 상태·권한을 다시 확인, 변경 사유 필수, 실제 변경 시 감사 기록,
--       같은 상태 재요청은 무변경(이벤트·버전 증가 없음). 실제 게시 개방 권한 부여나 운영 승인으로 해석하지 않는다.
--
-- 이 파일이 하는 일
--  1) public.distribution_runtime_controls: scope(global, blog, threads, instagram) 4행, live_enabled 기본 false.
--  2) public.distribution_runtime_control_events: 실제 변경만 기록(추가 전용).
--  3) public.distribution_set_live_control(...): 유일한 변경 경로(service_role 실행, 관리자 확인).
--  4) public.distribution_get_live_controls(actor): 관리자 읽기.
--  5) public.distribution_live_gate(uuid) 본문 교체: "전역 AND 채널". 행·리비전·초안이 없으면 false.
--     시드가 모두 false라서 적용 직후에도 지금(항상 false)과 같다.
--     원래 TODO 조건 1~4(연결·capability·미디어 권리·validation)는 D2-c(주인님 "나중에 판단")로 남기고,
--     선점·실행 맥락·게시 요청 함수가 이미 하는 연결·권리 검사는 그대로다. 조건 6(앱 env 스위치)은 DB 밖에 그대로 있다.
-- 기존 SQL은 고치지 않는다(forward only). 호출처 12곳은 그대로 둔다.

create table public.distribution_runtime_controls (
  scope text primary key check (scope in ('global', 'blog', 'threads', 'instagram')),
  live_enabled boolean not null default false,
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  version integer not null default 1 check (version >= 1),
  updated_by uuid,
  updated_at timestamptz not null default now()
);

insert into public.distribution_runtime_controls (scope, reason) values
  ('global', 'initial: closed'),
  ('blog', 'initial: closed'),
  ('threads', 'initial: closed'),
  ('instagram', 'initial: closed');

create table public.distribution_runtime_control_events (
  id bigint generated always as identity primary key,
  scope text not null check (scope in ('global', 'blog', 'threads', 'instagram')),
  from_enabled boolean not null,
  to_enabled boolean not null check (to_enabled <> from_enabled),
  from_version integer not null,
  to_version integer not null check (to_version = from_version + 1),
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  actor_id uuid not null,
  created_at timestamptz not null default now()
);

alter table public.distribution_runtime_controls enable row level security;
alter table public.distribution_runtime_control_events enable row level security;
revoke all on table public.distribution_runtime_controls from public, anon, authenticated, service_role;
revoke all on table public.distribution_runtime_control_events from public, anon, authenticated, service_role;

-- 표 보호: 행 추가·삭제·truncate 금지. 수정은 변경 함수가 거래 안에서 켠 표식이 있을 때만,
--          scope 고정·버전 +1·실제 값 변경일 때만. 이벤트는 표식이 있을 때 추가만.
create or replace function public.distribution_runtime_controls_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'RUNTIME_CONTROL_TRUNCATE_FORBIDDEN' using errcode = 'insufficient_privilege';
  end if;
  if tg_table_name = 'distribution_runtime_controls' then
    if tg_op in ('INSERT', 'DELETE') then
      raise exception 'RUNTIME_CONTROL_ROWS_FIXED' using errcode = 'insufficient_privilege';
    end if;
    if coalesce(current_setting('distribution.runtime_control_write', true), '') <> '1' then
      raise exception 'runtime controls change only through distribution_set_live_control' using errcode = 'insufficient_privilege';
    end if;
    if new.scope is distinct from old.scope
       or new.version is distinct from old.version + 1
       or new.live_enabled is not distinct from old.live_enabled
       or new.updated_by is null then
      raise exception 'invalid runtime control update' using errcode = 'check_violation';
    end if;
    return new;
  end if;
  -- distribution_runtime_control_events
  if tg_op <> 'INSERT' then
    raise exception 'RUNTIME_CONTROL_EVENTS_APPEND_ONLY' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(current_setting('distribution.runtime_control_write', true), '') <> '1' then
    raise exception 'runtime control events are written only by distribution_set_live_control' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger distribution_runtime_controls_guard_row
  before insert or update or delete on public.distribution_runtime_controls
  for each row execute function public.distribution_runtime_controls_guard();
create trigger distribution_runtime_controls_guard_truncate
  before truncate on public.distribution_runtime_controls
  for each statement execute function public.distribution_runtime_controls_guard();
create trigger distribution_runtime_control_events_guard_row
  before insert or update or delete on public.distribution_runtime_control_events
  for each row execute function public.distribution_runtime_controls_guard();
create trigger distribution_runtime_control_events_guard_truncate
  before truncate on public.distribution_runtime_control_events
  for each statement execute function public.distribution_runtime_controls_guard();

-- 변경 함수. 반환 {"scope","live_enabled","version","changed"}.
--  - 관리자 확인 → scope·enabled·reason 형식 → 행 잠금.
--  - 이미 같은 상태면 무변경으로 돌려준다(버전 검사 없이: 응답 유실 뒤 재요청이 충돌로 보이지 않게).
--  - 다른 상태로 바꿀 때만 expected_version 필수·일치(VERSION_CONFLICT), 행 수정 + 이벤트 1건을 같은 거래에서.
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
  if p_scope is null or p_scope not in ('global', 'blog', 'threads', 'instagram') then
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

-- 관리자 읽기. 반환 [{"scope","live_enabled","version","reason","updated_by","updated_at"}] scope 순.
create or replace function public.distribution_get_live_controls(p_actor_id uuid)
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
           order by array_position(array['global', 'blog', 'threads', 'instagram'], c.scope))
    from public.distribution_runtime_controls c
  ), '[]'::jsonb);
end;
$$;

-- gate: 전역 AND 채널. 행이 없거나 리비전·초안이 없으면 false(닫힘).
-- security definer: 호출자 권한과 무관하게 표를 읽는다(표는 모든 역할에서 회수됨). 실행 권한은 기존대로 모두 회수 상태.
create or replace function public.distribution_live_gate(p_draft_revision_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select g.live_enabled and c.live_enabled
    from public.distribution_draft_revisions r
    join public.distribution_channel_drafts d on d.id = r.draft_id
    join public.distribution_runtime_controls c on c.scope = d.channel
    join public.distribution_runtime_controls g on g.scope = 'global'
    where r.id = p_draft_revision_id
  ), false);
$$;

revoke all on function public.distribution_live_gate(uuid) from public, anon, authenticated, service_role;
revoke all on function public.distribution_runtime_controls_guard() from public, anon, authenticated, service_role;
revoke all on function public.distribution_set_live_control(uuid, text, boolean, integer, text) from public, anon, authenticated;
revoke all on function public.distribution_get_live_controls(uuid) from public, anon, authenticated;
grant execute on function public.distribution_set_live_control(uuid, text, boolean, integer, text) to service_role;
grant execute on function public.distribution_get_live_controls(uuid) to service_role;
