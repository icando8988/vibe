-- HOME-CONTENT APPLY(한 트랜잭션). 내용은 supabase/migrations/20261211160000_home_content.sql 그대로.
-- 적용 전 상태(PRECHECK state=before, ok_to_apply)가 아니면 아무것도 바꾸지 않고 멈춘다. 적용 직후 홈 공개값은 지금 홈과 같은 기본값이다.
begin;
do $guard$
begin
  if to_regprocedure('private.is_distribution_admin()') is null
     or to_regclass('private.home_content') is not null
     or to_regclass('private.home_content_events') is not null
     or to_regprocedure('private.home_content_text_ok(jsonb, integer, integer)') is not null
     or to_regprocedure('private.home_content_int_ok(jsonb, bigint, bigint)') is not null
     or to_regprocedure('private.home_content_date_ok(jsonb)') is not null
     or to_regprocedure('private.home_content_check(jsonb)') is not null
     or to_regprocedure('private.home_content_guard()') is not null
     or to_regprocedure('private.home_content_events_guard()') is not null
     or to_regprocedure('private.home_content_fail(text, text)') is not null
     or to_regprocedure('private.home_content_assert_admin()') is not null
     or to_regprocedure('private.home_content_public_json(jsonb)') is not null
     or to_regprocedure('private.home_content_changed_keys(jsonb, jsonb)') is not null
     or to_regprocedure('public.home_content_admin_save(jsonb, bigint, text)') is not null
     or to_regprocedure('public.home_content_admin_overview()') is not null
     or to_regprocedure('public.home_content_public()') is not null then
    raise exception 'HOME-CONTENT: 적용 전 상태가 아닙니다(PRECHECK state 확인)';
  end if;
end $guard$;

-- 홈 콘텐츠 편집: 공개 홈 히어로와 도전 수치 구역 글·숫자를 관리자 화면에서 고친다 (2026-12-11)
-- 근거: Master handoff msg_49f0a41d7b50 "VIBE 홈 콘텐츠 편집 백엔드",
--       계약 BE-HOME-CONTENT-CONTRACT-20261211-CC-BACKEND-01 r1.
--
-- 이 파일이 하는 일(기존 표·함수는 고치지 않는다, forward only)
--  1) private.home_content: 한 줄. 지금 공개 중인 홈 글·숫자(jsonb)와 version. 적용 때 지금 홈과 같은 기본값으로 채운다.
--     내용은 check 제약(private.home_content_check)으로 모양·길이·범위를 늘 지킨다. 줄 추가·삭제·truncate 금지, version은 +1씩만.
--  2) private.home_content_events: 저장 감사(추가만). 바뀐 키, 전·후 값, 사유, 저장자.
--  3) public.home_content_admin_save / home_content_admin_overview: 승인된 관리자(private.is_distribution_admin)만, authenticated 실행.
--     저장은 화면이 받은 version과 같을 때만(동시 수정 막기). 같은 내용이면 바꾸지 않고 기록도 남기지 않는다.
--  4) public.home_content_public(): anon·authenticated. 공개 글·숫자만(저장자·시각 없음). 훈련 목표 거리는 하루 × 일수로 계산해 준다.
-- 훈련 기록·Strava 표와 함수는 건드리지 않는다. 이 파일 함수 본문에 training_·strava 표 참조 없음.

-- ---------------------------------------------------------------------
-- 1. 내용 검사(표 check 제약과 저장 함수가 같이 쓴다)
-- ---------------------------------------------------------------------
-- 글 칸: 문자열, 금지 글자 없음, 앞뒤 공백 없음, 글자 수 p_min~p_max.
-- R2(독립 검수 msg_865f87a19512): btrim·[[:cntrl:]]는 NBSP·전각 공백·BOM·줄 구분 문자를 앱(JS)과 다르게 판단해서 쓰지 않는다.
-- 글자 목록을 직접 적는다. src/lib/content/home-content.ts의 HOME_TEXT_FORBIDDEN_CLASS·HOME_TEXT_EDGE_WS_CLASS와 같다(시험이 대조).
--  금지 글자(어디든): U+0001~001F(U+0000은 PostgreSQL 글에 들어올 수 없음), U+007F~009F, U+2028, U+2029, U+FEFF
--  앞뒤 공백: U+0009~000D, U+0020, U+00A0, U+1680, U+2000~200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF
create or replace function private.home_content_text_ok(p jsonb, p_min integer, p_max integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_typeof(p) = 'string'
    and (p #>> '{}') !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029\ufeff]'
    and (p #>> '{}') !~ '^[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]|[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]$'
    and char_length(p #>> '{}') between p_min and p_max, false)
$$;

-- 정수 칸: JSON 숫자, 소수 없음, p_min~p_max.
create or replace function private.home_content_int_ok(p jsonb, p_min bigint, p_max bigint)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_typeof(p) = 'number'
    and (p #>> '{}')::numeric = trunc((p #>> '{}')::numeric)
    and (p #>> '{}')::numeric between p_min and p_max, false)
$$;

-- 출항일: "TBD" 또는 달력에 있는 YYYY-MM-DD.
create or replace function private.home_content_date_ok(p jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare v text;
begin
  if coalesce(jsonb_typeof(p), '') <> 'string' then return false; end if;
  v := p #>> '{}';
  if v = 'TBD' then return true; end if;
  if v !~ '^\d{4}-\d{2}-\d{2}$' then return false; end if;
  perform make_date(substr(v, 1, 4)::int, substr(v, 6, 2)::int, substr(v, 9, 2)::int);
  return substr(v, 1, 4)::int >= 2000;
exception when others then
  return false;
end $$;

-- 내용 전체 검사. 맞으면 null, 아니면 오류 코드(INVALID_SHAPE, TOO_LONG, INVALID_DATE, INVALID_NUMBER, ACCENT_NOT_FOUND).
-- 키 집합은 정확히 같아야 한다(빠짐·더함 모두 INVALID_SHAPE). trainingGoalMeters는 저장하지 않는다(공개 때 계산).
create or replace function private.home_content_check(p jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  h jsonb;
  m jsonb;
  v_line jsonb;
  v_found boolean := false;
  v_accent text;
begin
  if coalesce(jsonb_typeof(p), '') <> 'object' then return 'INVALID_SHAPE'; end if;
  if (select array_agg(k order by k) from jsonb_object_keys(p) k) is distinct from array['hero', 'metrics'] then return 'INVALID_SHAPE'; end if;
  h := p -> 'hero';
  m := p -> 'metrics';
  if coalesce(jsonb_typeof(h), '') <> 'object' or coalesce(jsonb_typeof(m), '') <> 'object' then return 'INVALID_SHAPE'; end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(h) k)
     is distinct from array['departureDate', 'departureLabel', 'eyebrow', 'lead', 'note', 'titleAccent', 'titleLines'] then
    return 'INVALID_SHAPE';
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(m) k)
     is distinct from array['eyebrow', 'journeyDaysEstimate', 'journeyPlanKm', 'journeyPlanScopeLabel', 'journeySegments',
                            'title', 'trainingDailyMeters', 'trainingDays'] then
    return 'INVALID_SHAPE';
  end if;

  -- 모양(타입) 먼저, 길이·범위는 그다음
  if jsonb_typeof(h -> 'titleLines') <> 'array' or jsonb_array_length(h -> 'titleLines') not between 1 and 4 then return 'INVALID_SHAPE'; end if;
  for v_line in select x from jsonb_array_elements(h -> 'titleLines') x loop
    if jsonb_typeof(v_line) <> 'string' then return 'INVALID_SHAPE'; end if;
  end loop;
  if jsonb_typeof(h -> 'titleAccent') not in ('string', 'null') or jsonb_typeof(h -> 'note') not in ('string', 'null') then return 'INVALID_SHAPE'; end if;
  if jsonb_typeof(h -> 'eyebrow') <> 'string' or jsonb_typeof(h -> 'lead') <> 'string' or jsonb_typeof(h -> 'departureLabel') <> 'string'
     or jsonb_typeof(m -> 'eyebrow') <> 'string' or jsonb_typeof(m -> 'title') <> 'string' or jsonb_typeof(m -> 'journeyPlanScopeLabel') <> 'string' then
    return 'INVALID_SHAPE';
  end if;

  if not private.home_content_text_ok(h -> 'eyebrow', 1, 60) then return 'TOO_LONG'; end if;
  for v_line in select x from jsonb_array_elements(h -> 'titleLines') x loop
    if not private.home_content_text_ok(v_line, 1, 40) then return 'TOO_LONG'; end if;
  end loop;
  if jsonb_typeof(h -> 'titleAccent') = 'string' and not private.home_content_text_ok(h -> 'titleAccent', 1, 40) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(h -> 'lead', 1, 300) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(h -> 'departureLabel', 1, 40) then return 'TOO_LONG'; end if;
  if jsonb_typeof(h -> 'note') = 'string' and not private.home_content_text_ok(h -> 'note', 1, 200) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(m -> 'eyebrow', 1, 40) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(m -> 'title', 1, 80) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(m -> 'journeyPlanScopeLabel', 1, 20) then return 'TOO_LONG'; end if;

  if not private.home_content_date_ok(h -> 'departureDate') then return 'INVALID_DATE'; end if;

  if not (private.home_content_int_ok(m -> 'trainingDailyMeters', 1, 400000)
      and private.home_content_int_ok(m -> 'trainingDays', 1, 10000)
      and private.home_content_int_ok(m -> 'journeyPlanKm', 1, 100000)
      and private.home_content_int_ok(m -> 'journeySegments', 1, 200)
      and private.home_content_int_ok(m -> 'journeyDaysEstimate', 1, 5000)) then
    return 'INVALID_NUMBER';
  end if;

  if jsonb_typeof(h -> 'titleAccent') = 'string' then
    v_accent := h ->> 'titleAccent';
    for v_line in select x from jsonb_array_elements(h -> 'titleLines') x loop
      if strpos(v_line #>> '{}', v_accent) > 0 then v_found := true; end if;
    end loop;
    if not v_found then return 'ACCENT_NOT_FOUND'; end if;
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------
-- 2. 표
-- ---------------------------------------------------------------------
create table private.home_content (
  singleton   boolean primary key default true check (singleton),
  content     jsonb not null check (private.home_content_check(content) is null),
  version     bigint not null default 1 check (version >= 1),
  updated_at  timestamptz,
  updated_by  uuid
);

-- 기본값 = 2026-12-11 main c01110c 홈 화면 글·숫자 그대로(src/lib/content/home-content.ts HOME_CONTENT_DEFAULTS와 같다).
insert into private.home_content (content) values (jsonb_build_object(
  'hero', jsonb_build_object(
    'eyebrow', 'Wonderful_Odyssey',
    'titleLines', jsonb_build_array('지구 한 바퀴,', '페달로 잇는', 'mission'),
    'titleAccent', '페달',
    'lead', '원더풀의 자전거 세계일주 도전 계획. 자전거 한 대로 대륙과 마을을 잇는 길을 준비하고, 그 이야기를 블로그·Threads·Instagram에 남길 계획입니다.',
    'departureLabel', '부산항 출항 예정일',
    'departureDate', 'TBD',
    'note', '게시가 확인된 글만 아래에 모아 보여드리고, 채널별 준비 상태도 함께 안내합니다. 구독·신청 기능은 없습니다.'),
  'metrics', jsonb_build_object(
    'eyebrow', '숫자로 보는 도전',
    'title', '출항 전에는 훈련으로, 출항 뒤에는 길 위에서',
    'trainingDailyMeters', 38500,
    'trainingDays', 1000,
    'journeyPlanKm', 31929,
    'journeyPlanScopeLabel', '자전거 구간',
    'journeySegments', 13,
    'journeyDaysEstimate', 400)));

create table private.home_content_events (
  id            bigint generated always as identity primary key,
  event_type    text not null check (event_type in ('content_saved')),
  version       bigint not null check (version >= 2),
  actor_id      uuid not null,
  reason        text check (reason is null or char_length(reason) between 1 and 500),
  changed_keys  text[] not null check (cardinality(changed_keys) >= 1),
  before        jsonb not null,
  after         jsonb not null,
  created_at    timestamptz not null default now()
);

alter table private.home_content enable row level security;
alter table private.home_content_events enable row level security;
revoke all on table private.home_content from public, anon, authenticated, service_role;
revoke all on table private.home_content_events from public, anon, authenticated, service_role;
revoke all on sequence private.home_content_events_id_seq from public, anon, authenticated, service_role;

-- 한 줄 고정: insert·delete·truncate 금지, update는 version +1일 때만.
create or replace function private.home_content_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op in ('INSERT', 'DELETE', 'TRUNCATE') then
    raise exception 'HOME_CONTENT_FIXED: %', tg_op using errcode = 'insufficient_privilege';
  end if;
  if new.version is distinct from old.version + 1 then
    raise exception 'HOME_CONTENT_VERSION' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
create trigger home_content_guard before insert or update or delete on private.home_content
  for each row execute function private.home_content_guard();
create trigger home_content_no_truncate before truncate on private.home_content
  for each statement execute function private.home_content_guard();

-- 감사는 추가만.
create or replace function private.home_content_events_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'HOME_CONTENT_EVENTS_APPEND_ONLY: %', tg_op using errcode = 'insufficient_privilege';
end $$;
create trigger home_content_events_append_only before update or delete on private.home_content_events
  for each row execute function private.home_content_events_guard();
create trigger home_content_events_no_truncate before truncate on private.home_content_events
  for each statement execute function private.home_content_events_guard();

-- ---------------------------------------------------------------------
-- 3. 내부 helper (실행 권한 없음)
-- ---------------------------------------------------------------------
create or replace function private.home_content_fail(p_code text, p_errcode text default '22023')
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception '%', p_code using errcode = p_errcode;
end $$;

create or replace function private.home_content_assert_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := (select auth.uid());
begin
  if not coalesce(v_uid is not null and private.is_distribution_admin(), false) then
    perform private.home_content_fail('FORBIDDEN', '42501');
  end if;
  return v_uid;
end $$;

-- 공개 모양: 저장 내용 + metrics.trainingGoalMeters(하루 × 일수).
create or replace function private.home_content_public_json(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'hero', p -> 'hero',
    'metrics', (p -> 'metrics') || jsonb_build_object('trainingGoalMeters',
      ((p -> 'metrics' ->> 'trainingDailyMeters')::bigint * (p -> 'metrics' ->> 'trainingDays')::bigint)))
$$;

-- 바뀐 키 목록("hero.eyebrow" 꼴, 정렬).
create or replace function private.home_content_changed_keys(p_old jsonb, p_new jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(s.sec || '.' || k.key order by s.sec, k.key collate "C"), '{}')
    from (values ('hero'), ('metrics')) s(sec)
    cross join lateral jsonb_object_keys(p_new -> s.sec) k(key)
   where (p_old -> s.sec -> k.key) is distinct from (p_new -> s.sec -> k.key)
$$;

-- ---------------------------------------------------------------------
-- 4. 관리자 함수
-- ---------------------------------------------------------------------
-- 저장: p_content는 공개 모양에서 trainingGoalMeters를 뺀 것. version이 같아야 한다.
create or replace function public.home_content_admin_save(p_content jsonb, p_expected_version bigint, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.home_content_assert_admin();
  v_row private.home_content;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_err text;
  v_keys text[];
begin
  select * into v_row from private.home_content for update;
  if p_expected_version is distinct from v_row.version then perform private.home_content_fail('VERSION_CONFLICT', '40001'); end if;
  if v_reason is not null and char_length(v_reason) > 500 then perform private.home_content_fail('REASON_TOO_LONG'); end if;
  v_err := private.home_content_check(p_content);
  if v_err is not null then perform private.home_content_fail(v_err); end if;

  v_keys := private.home_content_changed_keys(v_row.content, p_content);
  if cardinality(v_keys) = 0 then
    return jsonb_build_object('changed', false, 'version', v_row.version);
  end if;

  update private.home_content
     set content = p_content, version = v_row.version + 1, updated_at = now(), updated_by = v_actor;
  insert into private.home_content_events (event_type, version, actor_id, reason, changed_keys, before, after)
  values ('content_saved', v_row.version + 1, v_actor, v_reason, v_keys, v_row.content, p_content);
  return jsonb_build_object('changed', true, 'version', v_row.version + 1);
end $$;

-- 관리자 화면 자료: 지금 내용(공개 모양), version, 마지막 저장 시각, 최근 감사 20개(저장자 id 없음, byMe만).
create or replace function public.home_content_admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.home_content_assert_admin();
  v_row private.home_content;
begin
  select * into v_row from private.home_content;
  return jsonb_build_object(
    'content', private.home_content_public_json(v_row.content),
    'version', v_row.version,
    'updatedAt', case when v_row.updated_at is null then null
                      else to_char(v_row.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'type', e.event_type,
               'at', to_char(e.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
               'byMe', e.actor_id = v_actor,
               'reason', e.reason,
               'changedKeys', to_jsonb(e.changed_keys)) order by e.id desc)
        from (select * from private.home_content_events order by id desc limit 20) e), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- 5. 공개 읽기
-- ---------------------------------------------------------------------
create or replace function public.home_content_public()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.home_content_public_json(c.content) from private.home_content c
$$;

-- ---------------------------------------------------------------------
-- 6. 실행 권한: 모두 회수한 뒤 필요한 역할에만 준다
-- ---------------------------------------------------------------------
revoke all on function private.home_content_text_ok(jsonb, integer, integer) from public, anon, authenticated, service_role;
revoke all on function private.home_content_int_ok(jsonb, bigint, bigint) from public, anon, authenticated, service_role;
revoke all on function private.home_content_date_ok(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.home_content_check(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.home_content_guard() from public, anon, authenticated, service_role;
revoke all on function private.home_content_events_guard() from public, anon, authenticated, service_role;
revoke all on function private.home_content_fail(text, text) from public, anon, authenticated, service_role;
revoke all on function private.home_content_assert_admin() from public, anon, authenticated, service_role;
revoke all on function private.home_content_public_json(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.home_content_changed_keys(jsonb, jsonb) from public, anon, authenticated, service_role;

revoke all on function public.home_content_admin_save(jsonb, bigint, text) from public, anon, authenticated, service_role;
revoke all on function public.home_content_admin_overview() from public, anon, authenticated, service_role;
revoke all on function public.home_content_public() from public, anon, authenticated, service_role;

grant execute on function public.home_content_admin_save(jsonb, bigint, text) to authenticated;
grant execute on function public.home_content_admin_overview() to authenticated;
grant execute on function public.home_content_public() to anon, authenticated;

commit;
