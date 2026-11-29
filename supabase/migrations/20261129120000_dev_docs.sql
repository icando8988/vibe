-- =====================================================================
-- 개발 문서 관리(DEV-DOCS) — 작업·요청·처리 기록 원본
-- 운영지침: docs/dev-management/개발문서관리-운영지침.md
-- 작성: CC-TESTER-01(주인님 직접 지시, 2026-11-29). 운영 적용은 주인님 승인과 배포 순서 확인 뒤.
-- 보강 R2: CC-BACKEND-01(DEV-DOCS-ADMIN-HARDEN-R2-20261130, 운영 미적용 상태에서 이 파일 자체를 수정).
-- 보강 R3: CC-BACKEND-01(DEV-DOCS-APPROVED-ADMIN, 운영 미적용 상태에서 이 파일 자체를 수정) — 관리자 판정을 D1(승인 관리자)로 맞춤.
--
-- 원칙
--  * 읽기: RLS — 승인된 관리자(private.is_distribution_admin(): admin 역할 AND approval_status='approved', D1)이면서
--    해당 프로젝트 구성원(private.is_dev_project_member)일 때만. 승인 전·반려·정지 관리자는 0행/forbidden.
--  * 쓰기: 표에 직접 쓰지 않는다. public.dev_docs_commit(p_project_id, p_ops) 한 함수가 한 트랜잭션으로
--    버전 확인(동시 변경)·멱등 키(중복 제출)·처리 기록을 함께 반영한다.
--  * 담당 세션 CLI는 service_role로 같은 함수를 부른다(구성원 확인 대신 service_role 확인).
--  * 기존 모금용 public.projects와 이름이 겹치지 않도록 dev_ 접두어를 쓴다.
--  * (R2) 함수는 화면·서비스 계층을 믿지 않는다. PostgREST로 직접 호출해도 아래 규칙을 DB가 강제한다.
--    - 허용된 키·상태·전환·필수 값(완료 판정자·검수 근거·배포 식별자·반려/차단 사유)만 받는다.
--    - 로그인 사용자의 기록자(actor·requester·handler)는 auth.uid(), 모든 시각(at·createdAt·updatedAt·
--      handledAt·completedAt)은 서버 시각이다. service_role(CLI)만 기록자를 역할 ID로 남길 수 있다.
--    - 변경한 작업·요청마다 같은 호출 안에 처리 기록이 있어야 하고, 처리 기록의 from/to는 실제 변경값이다.
--    - 승인 대기 전환에는 같은 호출의 승인 요청이, 승인 결정 전환에는 같은 호출의 요청 결정이 있어야 한다.
--    - 형식이 틀린 입력은 원시 SQL 오류 대신 dev_docs:invalid로 거절한다.
-- =====================================================================

create table if not exists public.dev_projects (
  id text primary key check (id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  name text not null,
  doc jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.dev_project_members (
  project_id text not null references public.dev_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  member_role text not null default 'owner' check (member_role in ('owner', 'admin')),
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table if not exists public.dev_tasks (
  project_id text not null references public.dev_projects(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  status text not null check (status in ('planned', 'awaiting_approval', 'in_progress', 'blocked', 'in_review', 'done')),
  version integer not null default 1,
  doc jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (project_id, id)
);

create table if not exists public.dev_requests (
  project_id text not null references public.dev_projects(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$'),
  task_id text,
  status text not null check (status in ('open', 'claimed', 'done', 'rejected', 'conflict')),
  idempotency_key text not null,
  version integer not null default 1,
  doc jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (project_id, id),
  unique (project_id, idempotency_key)
);

create table if not exists public.dev_events (
  id uuid primary key,
  project_id text not null references public.dev_projects(id) on delete cascade,
  entity text not null check (entity in ('task', 'request')),
  entity_id text not null,
  idempotency_key text,
  at timestamptz not null default now(),
  doc jsonb not null
);
create unique index if not exists dev_events_project_key on public.dev_events (project_id, idempotency_key) where idempotency_key is not null;
create index if not exists dev_events_entity on public.dev_events (project_id, entity, entity_id);

-- 구성원 판정(호출자 본인). 기존 private.is_admin()과 같은 패턴.
create or replace function private.is_dev_project_member(p_project_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.dev_project_members m
    where m.project_id = p_project_id and m.user_id = (select auth.uid())
  );
$$;
revoke all on function private.is_dev_project_member(text) from public, anon, authenticated;
grant execute on function private.is_dev_project_member(text) to authenticated;

alter table public.dev_projects enable row level security;
alter table public.dev_project_members enable row level security;
alter table public.dev_tasks enable row level security;
alter table public.dev_requests enable row level security;
alter table public.dev_events enable row level security;

revoke all on public.dev_projects, public.dev_project_members, public.dev_tasks, public.dev_requests, public.dev_events from anon, authenticated;
grant select on public.dev_projects, public.dev_project_members, public.dev_tasks, public.dev_requests, public.dev_events to authenticated;

create policy dev_projects_read on public.dev_projects for select to authenticated
  using ((select private.is_distribution_admin()) and (select private.is_dev_project_member(id)));
create policy dev_members_read on public.dev_project_members for select to authenticated
  using ((select private.is_distribution_admin()) and user_id = (select auth.uid()));
create policy dev_tasks_read on public.dev_tasks for select to authenticated
  using ((select private.is_distribution_admin()) and (select private.is_dev_project_member(project_id)));
create policy dev_requests_read on public.dev_requests for select to authenticated
  using ((select private.is_distribution_admin()) and (select private.is_dev_project_member(project_id)));
create policy dev_events_read on public.dev_events for select to authenticated
  using ((select private.is_distribution_admin()) and (select private.is_dev_project_member(project_id)));

-- ---------------------------------------------------------------------
-- (R2) 입력 검사 보조 함수. dev_docs_commit(소유자 권한) 안에서만 부른다. 클라이언트 역할에는 실행 권한이 없다.
-- ---------------------------------------------------------------------

-- 문자열 필드: 없음/JSON null → null(필수면 거절), 문자열이 아니면 거절, 길이 초과 거절, 필수인데 공백뿐이면 거절.
create or replace function private.dev_docs_str(p_value jsonb, p_max integer, p_required boolean)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    if p_required then raise exception 'dev_docs:invalid'; end if;
    return null;
  end if;
  if jsonb_typeof(p_value) <> 'string' then raise exception 'dev_docs:invalid'; end if;
  v := p_value #>> '{}';
  if char_length(v) > p_max then raise exception 'dev_docs:invalid'; end if;
  if p_required and btrim(v) = '' then raise exception 'dev_docs:invalid'; end if;
  return v;
end;
$$;

-- 문자열 목록(결과 링크·선행 작업): 없음 → [], 배열·문자열·개수·길이 검사.
create or replace function private.dev_docs_str_list(p_value jsonb, p_max_items integer, p_max_len integer)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then return '[]'::jsonb; end if;
  if jsonb_typeof(p_value) <> 'array' or jsonb_array_length(p_value) > p_max_items then raise exception 'dev_docs:invalid'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_value) e
    where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') > p_max_len or btrim(e #>> '{}') = ''
  ) then
    raise exception 'dev_docs:invalid';
  end if;
  return p_value;
end;
$$;

-- 객체의 키가 허용 목록 안에만 있는지.
create or replace function private.dev_docs_keys_ok(p_obj jsonb, p_allowed text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  -- 값이 없으면(null) false. 판정 결과가 null이 되어 검사를 통과하는 일이 없게 한다.
  select coalesce(jsonb_typeof(p_obj) = 'object', false)
     and not exists (select 1 from jsonb_object_keys(p_obj) k where not (k = any (p_allowed)));
$$;

-- 작업 상태 전환표(src/server/dev-docs/model.ts ALLOWED와 같다).
create or replace function private.dev_docs_task_step_ok(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_from
    when 'planned' then p_to in ('awaiting_approval', 'in_progress')
    when 'awaiting_approval' then p_to = 'planned'
    when 'in_progress' then p_to in ('blocked', 'in_review')
    when 'blocked' then p_to = 'in_progress'
    when 'in_review' then p_to in ('in_progress', 'done')
    else false
  end;
$$;

revoke all on function private.dev_docs_str(jsonb, integer, boolean) from public, anon, authenticated, service_role;
revoke all on function private.dev_docs_str_list(jsonb, integer, integer) from public, anon, authenticated, service_role;
revoke all on function private.dev_docs_keys_ok(jsonb, text[]) from public, anon, authenticated, service_role;
revoke all on function private.dev_docs_task_step_ok(text, text) from public, anon, authenticated, service_role;

-- 쓰기 단일 진입점. 오류 메시지 앞머리로 종류를 알린다:
--   dev_docs:forbidden / dev_docs:not_found / dev_docs:version_conflict / dev_docs:invalid / dev_docs:duplicate_key:<id>
create or replace function public.dev_docs_commit(p_project_id text, p_ops jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_service boolean := coalesce((select auth.role()), '') = 'service_role';
  v_uid uuid := (select auth.uid());
  -- 한 호출의 모든 시각은 같은 서버 시각(UTC ISO, 서비스 계층 toISOString()과 같은 모양)
  v_now text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  c_task_keys constant text[] := array['id', 'projectId', 'title', 'program', 'role', 'session', 'status', 'approval', 'priority',
    'dependsOn', 'scope', 'acceptance', 'nextStep', 'blockedReason', 'resumeCondition', 'resultLinks', 'reviewer', 'completedAt',
    'deploy', 'deployRef', 'version', 'createdAt', 'updatedAt'];
  c_request_keys constant text[] := array['id', 'projectId', 'taskId', 'type', 'title', 'body', 'requester', 'targetRole', 'scope',
    'status', 'decision', 'handler', 'handledAt', 'nextCheck', 'resultEvidence', 'proposal', 'idempotencyKey', 'version',
    'createdAt', 'updatedAt'];
  c_event_keys constant text[] := array['id', 'projectId', 'entity', 'entityId', 'action', 'from', 'to', 'actor', 'note',
    'idempotencyKey', 'at'];
  c_id_re constant text := '^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$';
  c_uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  op jsonb;
  v_kind text;
  v_obj jsonb;
  v_patch jsonb;
  v_new jsonb;
  v_id text;
  v_expected integer;
  v_existing text;
  v_actor text;
  v_to text;
  v_approval text;
  v_text text;
  v_text2 text;
  v_links jsonb;
  v_type text;
  v_task_id text;
  v_decision text;
  v_key text;
  v_pair jsonb;
  v_cur_status text;
  v_cur_approval text;
  v_cur_deploy text;
  v_cur_links jsonb;
  v_cur_version integer;
  v_cur_type text;
  v_cur_task text;
  -- 이번 호출에서 바뀐 대상: "task:<id>" / "request:<id>" → {"status":[from,to], "deploy":[from,to]}
  v_mutated jsonb := '{}'::jsonb;
  v_evented text[] := '{}';
  v_need text[] := '{}';
  v_have text[] := '{}';
begin
  if not v_service and not ((select private.is_distribution_admin()) and (select private.is_dev_project_member(p_project_id))) then
    raise exception 'dev_docs:forbidden';
  end if;
  if not v_service and v_uid is null then
    raise exception 'dev_docs:forbidden';
  end if;
  if p_project_id is null or p_project_id !~ c_id_re
     or p_ops is null or jsonb_typeof(p_ops) <> 'array'
     or jsonb_array_length(p_ops) = 0 or jsonb_array_length(p_ops) > 20
     or octet_length(p_ops::text) > 1500000 then
    raise exception 'dev_docs:invalid';
  end if;
  -- 로그인 사용자의 기록자는 서버가 정한다. service_role(CLI)은 각 op의 역할 ID를 검사해 쓴다.
  v_actor := case when v_service then null else v_uid::text end;

  begin
    for op in select * from jsonb_array_elements(p_ops) loop
      if jsonb_typeof(op) <> 'object' then raise exception 'dev_docs:invalid'; end if;
      v_kind := op->>'kind';

      if v_kind = 'upsert_project' then
        if not v_service then raise exception 'dev_docs:forbidden'; end if;
        v_obj := op->'project';
        if coalesce(jsonb_typeof(v_obj), '') <> 'object' or private.dev_docs_str(v_obj->'id', 80, true) <> p_project_id then
          raise exception 'dev_docs:invalid';
        end if;
        perform private.dev_docs_str(v_obj->'name', 200, true);
        insert into public.dev_projects (id, name, doc)
          values (v_obj->>'id', v_obj->>'name', v_obj)
          on conflict (id) do update set name = excluded.name, doc = excluded.doc, updated_at = now();
        insert into public.dev_project_members (project_id, user_id)
          select v_obj->>'id', m::uuid from jsonb_array_elements_text(coalesce(v_obj->'memberIds', '[]'::jsonb)) m
          on conflict do nothing;

      elsif v_kind = 'insert_task' then
        v_obj := op->'task';
        if not private.dev_docs_keys_ok(v_obj, c_task_keys) then raise exception 'dev_docs:invalid'; end if;
        v_id := private.dev_docs_str(v_obj->'id', 80, true);
        if v_id !~ c_id_re then raise exception 'dev_docs:invalid'; end if;
        perform private.dev_docs_str(v_obj->'title', 300, true);
        perform private.dev_docs_str(v_obj->'program', 80, false);
        perform private.dev_docs_str(v_obj->'role', 80, false);
        perform private.dev_docs_str(v_obj->'session', 120, false);
        perform private.dev_docs_str(v_obj->'scope', 20000, false);
        perform private.dev_docs_str(v_obj->'acceptance', 20000, false);
        perform private.dev_docs_str(v_obj->'nextStep', 20000, false);
        perform private.dev_docs_str_list(v_obj->'dependsOn', 50, 80);
        if coalesce(private.dev_docs_str(v_obj->'status', 40, false), 'planned') <> 'planned'
           or coalesce(private.dev_docs_str(v_obj->'approval', 40, false), '') not in ('not_required', 'pending')
           or coalesce(private.dev_docs_str(v_obj->'priority', 40, false), 'normal') not in ('high', 'normal', 'low')
           or coalesce(private.dev_docs_str(v_obj->'deploy', 40, false), 'not_applicable') <> 'not_applicable'
           or coalesce(private.dev_docs_str(v_obj->'deployRef', 200, false), '') <> ''
           or coalesce(private.dev_docs_str(v_obj->'reviewer', 200, false), '') <> ''
           or coalesce(private.dev_docs_str(v_obj->'blockedReason', 20000, false), '') <> ''
           or coalesce(private.dev_docs_str(v_obj->'resumeCondition', 20000, false), '') <> ''
           or private.dev_docs_str(v_obj->'completedAt', 40, false) is not null
           or jsonb_array_length(private.dev_docs_str_list(v_obj->'resultLinks', 50, 2000)) <> 0 then
          raise exception 'dev_docs:invalid';
        end if;
        v_new := v_obj || jsonb_build_object(
          'id', v_id, 'projectId', p_project_id, 'status', 'planned', 'version', 1,
          'priority', coalesce(v_obj->>'priority', 'normal'),
          'dependsOn', private.dev_docs_str_list(v_obj->'dependsOn', 50, 80),
          'deploy', 'not_applicable', 'deployRef', '', 'reviewer', '', 'completedAt', null, 'resultLinks', '[]'::jsonb,
          'blockedReason', '', 'resumeCondition', '', 'createdAt', v_now, 'updatedAt', v_now);
        begin
          insert into public.dev_tasks (project_id, id, status, version, doc) values (p_project_id, v_id, 'planned', 1, v_new);
        exception when unique_violation then
          raise exception 'dev_docs:invalid';
        end;
        v_mutated := v_mutated || jsonb_build_object('task:' || v_id, jsonb_build_object('status', jsonb_build_array(null, 'planned')));

      elsif v_kind = 'update_task' then
        v_id := private.dev_docs_str(op->'id', 80, true);
        if coalesce(jsonb_typeof(op->'expectedVersion'), '') <> 'number' or coalesce(op->>'expectedVersion', '') !~ '^[0-9]{1,9}$' then
          raise exception 'dev_docs:invalid';
        end if;
        v_expected := (op->>'expectedVersion')::integer;
        v_patch := op->'patch';
        if coalesce(jsonb_typeof(v_patch), '') <> 'object' then raise exception 'dev_docs:invalid'; end if;
        select t.status, t.doc->>'approval', t.doc->>'deploy', coalesce(t.doc->'resultLinks', '[]'::jsonb), t.version
          into v_cur_status, v_cur_approval, v_cur_deploy, v_cur_links, v_cur_version
          from public.dev_tasks t where t.project_id = p_project_id and t.id = v_id
          for update;
        if not found then raise exception 'dev_docs:not_found'; end if;
        if v_cur_version <> v_expected then raise exception 'dev_docs:version_conflict'; end if;

        if v_patch ? 'status' then
          v_to := private.dev_docs_str(v_patch->'status', 40, true);
          if not private.dev_docs_task_step_ok(v_cur_status, v_to) then raise exception 'dev_docs:invalid'; end if;
          if v_to = 'awaiting_approval' then
            if not private.dev_docs_keys_ok(v_patch, array['status', 'approval', 'updatedAt'])
               or private.dev_docs_str(v_patch->'approval', 40, true) <> 'pending' then
              raise exception 'dev_docs:invalid';
            end if;
            v_new := jsonb_build_object('status', v_to, 'approval', 'pending');
            v_need := v_need || ('req:' || v_id);
          elsif v_to = 'planned' then
            if not private.dev_docs_keys_ok(v_patch, array['status', 'approval', 'blockedReason', 'updatedAt']) then
              raise exception 'dev_docs:invalid';
            end if;
            v_approval := private.dev_docs_str(v_patch->'approval', 40, true);
            v_text := coalesce(private.dev_docs_str(v_patch->'blockedReason', 20000, false), '');
            if v_approval not in ('approved', 'rejected')
               or (v_approval = 'rejected' and btrim(v_text) = '')
               or (v_approval = 'approved' and v_text <> '') then
              raise exception 'dev_docs:invalid';
            end if;
            v_new := jsonb_build_object('status', v_to, 'approval', v_approval, 'blockedReason', v_text);
            v_need := v_need || ('dec:' || v_id || ':' || v_approval);
          elsif v_to = 'in_progress' then
            if not private.dev_docs_keys_ok(v_patch, array['status', 'blockedReason', 'resumeCondition', 'updatedAt'])
               or coalesce(private.dev_docs_str(v_patch->'blockedReason', 20000, false), '') <> ''
               or coalesce(private.dev_docs_str(v_patch->'resumeCondition', 20000, false), '') <> ''
               or (v_cur_status = 'planned' and coalesce(v_cur_approval, '') in ('pending', 'rejected')) then
              raise exception 'dev_docs:invalid';
            end if;
            v_new := jsonb_build_object('status', v_to, 'blockedReason', '', 'resumeCondition', '');
          elsif v_to = 'blocked' then
            if not private.dev_docs_keys_ok(v_patch, array['status', 'blockedReason', 'resumeCondition', 'updatedAt']) then
              raise exception 'dev_docs:invalid';
            end if;
            v_text := private.dev_docs_str(v_patch->'blockedReason', 20000, true);
            v_text2 := private.dev_docs_str(v_patch->'resumeCondition', 20000, true);
            v_new := jsonb_build_object('status', v_to, 'blockedReason', v_text, 'resumeCondition', v_text2);
          elsif v_to = 'in_review' then
            if not private.dev_docs_keys_ok(v_patch, array['status', 'resultLinks', 'updatedAt']) then
              raise exception 'dev_docs:invalid';
            end if;
            v_links := private.dev_docs_str_list(v_patch->'resultLinks', 50, 2000);
            if not (v_cur_links <@ v_links) then raise exception 'dev_docs:invalid'; end if;
            v_new := jsonb_build_object('status', v_to, 'resultLinks', v_links);
          elsif v_to = 'done' then
            if not private.dev_docs_keys_ok(v_patch, array['status', 'reviewer', 'resultLinks', 'completedAt', 'updatedAt']) then
              raise exception 'dev_docs:invalid';
            end if;
            v_text := private.dev_docs_str(v_patch->'reviewer', 200, true);
            v_links := private.dev_docs_str_list(v_patch->'resultLinks', 50, 2000);
            if jsonb_array_length(v_links) = 0 or not (v_cur_links <@ v_links) then raise exception 'dev_docs:invalid'; end if;
            v_new := jsonb_build_object('status', v_to, 'reviewer', btrim(v_text), 'resultLinks', v_links, 'completedAt', v_now);
          else
            raise exception 'dev_docs:invalid';
          end if;
          v_pair := jsonb_build_object('status', jsonb_build_array(v_cur_status, v_to));
        else
          -- 배포 상태만 바꾸는 변경
          if not private.dev_docs_keys_ok(v_patch, array['deploy', 'deployRef', 'updatedAt']) then
            raise exception 'dev_docs:invalid';
          end if;
          v_to := private.dev_docs_str(v_patch->'deploy', 40, true);
          v_text := btrim(coalesce(private.dev_docs_str(v_patch->'deployRef', 200, false), ''));
          if v_to not in ('not_applicable', 'local_only', 'undeployed', 'deployed') or (v_to = 'deployed' and v_text = '') then
            raise exception 'dev_docs:invalid';
          end if;
          v_new := jsonb_build_object('deploy', v_to, 'deployRef', v_text);
          v_pair := jsonb_build_object('deploy', jsonb_build_array(v_cur_deploy, v_to));
        end if;

        update public.dev_tasks t
          set doc = t.doc || v_new || jsonb_build_object('id', t.id, 'projectId', p_project_id, 'version', t.version + 1, 'updatedAt', v_now),
              status = coalesce(v_new->>'status', t.status),
              version = t.version + 1,
              updated_at = now()
          where t.project_id = p_project_id and t.id = v_id;
        v_mutated := v_mutated || jsonb_build_object('task:' || v_id, coalesce(v_mutated->('task:' || v_id), '{}'::jsonb) || v_pair);

      elsif v_kind = 'insert_request' then
        v_obj := op->'request';
        if not private.dev_docs_keys_ok(v_obj, c_request_keys) then raise exception 'dev_docs:invalid'; end if;
        v_id := private.dev_docs_str(v_obj->'id', 80, true);
        if v_id !~ c_id_re then raise exception 'dev_docs:invalid'; end if;
        v_type := private.dev_docs_str(v_obj->'type', 40, true);
        if v_type not in ('approval', 'admin_action', 'doc_proposal', 'role_memo') then raise exception 'dev_docs:invalid'; end if;
        perform private.dev_docs_str(v_obj->'title', 300, true);
        perform private.dev_docs_str(v_obj->'body', 20000, false);
        perform private.dev_docs_str(v_obj->'targetRole', 80, false);
        perform private.dev_docs_str(v_obj->'scope', 20000, false);
        perform private.dev_docs_str(v_obj->'nextCheck', 2000, false);
        v_key := private.dev_docs_str(v_obj->'idempotencyKey', 160, true);
        if char_length(btrim(v_key)) < 8 then raise exception 'dev_docs:invalid'; end if;
        if coalesce(private.dev_docs_str(v_obj->'status', 40, false), 'open') <> 'open'
           or private.dev_docs_str(v_obj->'decision', 40, false) is not null
           or coalesce(private.dev_docs_str(v_obj->'handler', 120, false), '') <> ''
           or private.dev_docs_str(v_obj->'handledAt', 40, false) is not null
           or coalesce(private.dev_docs_str(v_obj->'resultEvidence', 20000, false), '') <> '' then
          raise exception 'dev_docs:invalid';
        end if;
        v_task_id := private.dev_docs_str(v_obj->'taskId', 80, false);
        if v_task_id is not null and not exists (select 1 from public.dev_tasks t where t.project_id = p_project_id and t.id = v_task_id) then
          raise exception 'dev_docs:invalid';
        end if;
        if v_type = 'approval' and v_task_id is null then raise exception 'dev_docs:invalid'; end if;
        if v_type = 'doc_proposal' then
          if not private.dev_docs_keys_ok(v_obj->'proposal', array['docId', 'path', 'baseHash', 'proposedText', 'memo']) then
            raise exception 'dev_docs:invalid';
          end if;
          perform private.dev_docs_str(v_obj->'proposal'->'docId', 80, false);
          perform private.dev_docs_str(v_obj->'proposal'->'path', 500, true);
          perform private.dev_docs_str(v_obj->'proposal'->'baseHash', 128, true);
          perform private.dev_docs_str(v_obj->'proposal'->'proposedText', 600000, false);
          perform private.dev_docs_str(v_obj->'proposal'->'memo', 2000, false);
        elsif v_obj ? 'proposal' and jsonb_typeof(v_obj->'proposal') <> 'null' then
          raise exception 'dev_docs:invalid';
        end if;
        v_text := coalesce(v_actor, private.dev_docs_str(v_obj->'requester', 120, true));

        select r.id into v_existing from public.dev_requests r
          where r.project_id = p_project_id and r.idempotency_key = v_key;
        if v_existing is not null then raise exception 'dev_docs:duplicate_key:%', v_existing; end if;
        v_new := v_obj || jsonb_build_object(
          'id', v_id, 'projectId', p_project_id, 'taskId', v_task_id, 'type', v_type, 'requester', v_text,
          'status', 'open', 'decision', null, 'handler', '', 'handledAt', null, 'resultEvidence', '',
          'proposal', case when v_type = 'doc_proposal' then v_obj->'proposal' else null end,
          'idempotencyKey', v_key, 'version', 1, 'createdAt', v_now, 'updatedAt', v_now);
        insert into public.dev_requests (project_id, id, task_id, status, idempotency_key, version, doc)
          values (p_project_id, v_id, v_task_id, 'open', v_key, 1, v_new);
        if v_type = 'approval' then v_have := v_have || ('req:' || v_task_id); end if;
        v_mutated := v_mutated || jsonb_build_object('request:' || v_id, jsonb_build_object('status', jsonb_build_array(null, 'open')));

      elsif v_kind = 'update_request' then
        v_id := private.dev_docs_str(op->'id', 80, true);
        if coalesce(jsonb_typeof(op->'expectedVersion'), '') <> 'number' or coalesce(op->>'expectedVersion', '') !~ '^[0-9]{1,9}$' then
          raise exception 'dev_docs:invalid';
        end if;
        v_expected := (op->>'expectedVersion')::integer;
        v_patch := op->'patch';
        if not private.dev_docs_keys_ok(v_patch, array['status', 'decision', 'handler', 'handledAt', 'resultEvidence', 'updatedAt']) then
          raise exception 'dev_docs:invalid';
        end if;
        select r.status, r.doc->>'type', r.task_id, r.version
          into v_cur_status, v_cur_type, v_cur_task, v_cur_version
          from public.dev_requests r where r.project_id = p_project_id and r.id = v_id
          for update;
        if not found then raise exception 'dev_docs:not_found'; end if;
        if v_cur_version <> v_expected then raise exception 'dev_docs:version_conflict'; end if;

        v_to := private.dev_docs_str(v_patch->'status', 40, true);
        v_decision := private.dev_docs_str(v_patch->'decision', 40, false);
        v_text := btrim(coalesce(private.dev_docs_str(v_patch->'resultEvidence', 20000, false), ''));
        v_text2 := coalesce(v_actor, btrim(private.dev_docs_str(v_patch->'handler', 120, true)));
        if v_to = 'claimed' then
          if v_cur_status <> 'open' or v_decision is not null or v_text <> '' then raise exception 'dev_docs:invalid'; end if;
          v_new := jsonb_build_object('status', v_to, 'handler', v_text2);
        elsif v_to in ('done', 'rejected', 'conflict') then
          if v_cur_type = 'approval' then
            -- 승인 요청은 대기 상태에서 승인(done)·반려(rejected)로만 끝난다. 반려에는 사유가 필요하다.
            if v_cur_status <> 'open'
               or (v_to = 'done' and v_decision is distinct from 'approved')
               or (v_to = 'rejected' and (v_decision is distinct from 'rejected' or v_text = ''))
               or v_to = 'conflict' then
              raise exception 'dev_docs:invalid';
            end if;
            if v_cur_task is not null then v_have := v_have || ('dec:' || v_cur_task || ':' || v_decision); end if;
          else
            if v_decision is not null or v_text = ''
               or (v_to = 'done' and v_cur_status not in ('open', 'claimed'))
               or (v_to = 'rejected' and v_cur_status not in ('open', 'claimed', 'conflict'))
               or (v_to = 'conflict' and (v_cur_type <> 'doc_proposal' or v_cur_status not in ('open', 'claimed'))) then
              raise exception 'dev_docs:invalid';
            end if;
          end if;
          v_new := jsonb_build_object('status', v_to, 'handler', v_text2, 'handledAt', v_now, 'resultEvidence', v_text)
            || case when v_cur_type = 'approval' then jsonb_build_object('decision', v_decision) else '{}'::jsonb end;
        else
          raise exception 'dev_docs:invalid';
        end if;

        update public.dev_requests r
          set doc = r.doc || v_new || jsonb_build_object('id', r.id, 'projectId', p_project_id, 'version', r.version + 1, 'updatedAt', v_now),
              status = v_to,
              version = r.version + 1,
              updated_at = now()
          where r.project_id = p_project_id and r.id = v_id;
        v_mutated := v_mutated || jsonb_build_object('request:' || v_id,
          coalesce(v_mutated->('request:' || v_id), '{}'::jsonb) || jsonb_build_object('status', jsonb_build_array(v_cur_status, v_to)));

      elsif v_kind = 'insert_event' then
        v_obj := op->'event';
        if not private.dev_docs_keys_ok(v_obj, c_event_keys) then raise exception 'dev_docs:invalid'; end if;
        v_id := private.dev_docs_str(v_obj->'id', 40, true);
        if v_id !~ c_uuid_re then raise exception 'dev_docs:invalid'; end if;
        v_type := private.dev_docs_str(v_obj->'entity', 20, true);
        v_task_id := private.dev_docs_str(v_obj->'entityId', 80, true);
        v_text := private.dev_docs_str(v_obj->'action', 40, true);
        if v_type not in ('task', 'request') or v_text !~ '^[a-z_]{1,40}$' then raise exception 'dev_docs:invalid'; end if;
        perform private.dev_docs_str(v_obj->'note', 20000, false);
        v_key := private.dev_docs_str(v_obj->'idempotencyKey', 160, false);
        if v_key is not null and char_length(btrim(v_key)) < 8 then raise exception 'dev_docs:invalid'; end if;
        -- 처리 기록은 같은 호출에서 실제로 바꾼 대상에만 남길 수 있고, from/to는 실제 변경값이다.
        v_pair := v_mutated->(v_type || ':' || v_task_id);
        if v_pair is null then raise exception 'dev_docs:invalid'; end if;
        v_pair := case when v_text = 'deploy' then v_pair->'deploy' else v_pair->'status' end;
        if v_pair is null then raise exception 'dev_docs:invalid'; end if;
        v_text2 := coalesce(v_actor, btrim(private.dev_docs_str(v_obj->'actor', 120, true)));
        v_new := v_obj || jsonb_build_object(
          'id', v_id, 'projectId', p_project_id, 'entity', v_type, 'entityId', v_task_id, 'action', v_text,
          'from', v_pair->0, 'to', v_pair->1, 'actor', v_text2, 'note', coalesce(v_obj->>'note', ''),
          'idempotencyKey', v_key, 'at', v_now);
        begin
          insert into public.dev_events (id, project_id, entity, entity_id, idempotency_key, at, doc)
            values (v_id::uuid, p_project_id, v_type, v_task_id, v_key, now(), v_new);
        exception when unique_violation then
          raise exception 'dev_docs:duplicate_key:%', v_task_id;
        end;
        v_evented := v_evented || (v_type || ':' || v_task_id);

      else
        raise exception 'dev_docs:invalid';
      end if;
    end loop;

    -- 바꾼 대상마다 처리 기록이 있어야 한다.
    if exists (select 1 from jsonb_object_keys(v_mutated) k where not (k = any (v_evented))) then
      raise exception 'dev_docs:invalid';
    end if;
    -- 승인 대기 전환에는 승인 요청이, 승인 결정 전환에는 요청 결정이 같은 호출에 있어야 한다.
    if exists (select 1 from unnest(v_need) n where not (n = any (v_have))) then
      raise exception 'dev_docs:invalid';
    end if;
  exception
    -- 형식 오류(형 변환·길이·제약 위반)는 원시 오류 대신 정해진 거절로 바꾼다. dev_docs:* 예외는 그대로 올라간다.
    when data_exception or not_null_violation or check_violation or foreign_key_violation then
      raise exception 'dev_docs:invalid';
  end;
end;
$$;

revoke all on function public.dev_docs_commit(text, jsonb) from public, anon;
grant execute on function public.dev_docs_commit(text, jsonb) to authenticated, service_role;
