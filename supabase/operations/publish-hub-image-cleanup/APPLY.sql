-- 허브 사진 정리 APPLY: migration 20261210130000_publish_hub_image_cleanup.sql 바이트 그대로를 한 트랜잭션으로. 자체 멈춤 조건은 migration 머리.
begin;
-- =====================================================================
-- 허브 사진 정리(Claude-backend, 2026-12-10). 운영에 들어간 20261209220000은 고치지 않고 이 파일 하나를 더한다.
-- 1. 설정 표 publish_hub_image_cleanup(행 하나): mode off | count | delete, 기본 count(세기만). delete는 관리자 설정 함수로만 바꾼다.
-- 2. 정리 후보: 버킷 publish-hub의 hub/ 사진 중 어느 원문(보관 포함)·어느 미리보기(모든 상태)에서도 안 쓰고,
--    올린 지 정해진 시간(서버 7일, 함수 최소 1일)이 지난 것. 파일 삭제는 서버가 Storage API로 한다(SQL로 지우지 않음).
-- 3. 지우기 직전 다시 확인 함수, 실행 기록(audit_events 한 줄).
-- 4. save_item·save_target: 아직 어디에서도 안 쓰는 새 사진 경로는 보관함에 실제로 있어야 저장(정리된 사진으로 깨진 글 막기).
--    두 함수는 운영 본문 그대로에 확인 네 줄만 더했다(생성기가 잘라 붙임). storage가 없는 환경에서는 확인을 건너뛴다.
-- 멈춤: 허브 표가 없음, 이미 적용됨, 저장 함수 본문이 운영 판(지문)과 다름.
-- =====================================================================
do $guard$
declare
  v_item text;
  v_target text;
begin
  if to_regclass('public.publish_hub_items') is null or to_regclass('public.publish_hub_targets') is null then
    raise exception '허브 사진 정리 멈춤: 허브 표가 없습니다(허브 migration 먼저).' using errcode = 'check_violation';
  end if;
  if to_regclass('public.publish_hub_image_cleanup') is not null or to_regprocedure('public.publish_hub_image_paths(jsonb)') is not null then
    raise exception '허브 사진 정리 멈춤: 이미 적용되어 있습니다.' using errcode = 'check_violation';
  end if;
  select md5(replace(p.prosrc, chr(13), '')) into v_item from pg_proc p where p.oid = to_regprocedure('public.publish_hub_save_item(uuid, uuid, integer, text, text, text, text[], jsonb, integer, text)');
  select md5(replace(p.prosrc, chr(13), '')) into v_target from pg_proc p where p.oid = to_regprocedure('public.publish_hub_save_target(uuid, uuid, text, jsonb, integer)');
  if v_item is distinct from '6a2e64aa0a2c7768b6698a62ae6a2e1a' or v_target is distinct from '152dfc8449e6aec4e855363a80d7a29d' then
    raise exception '허브 사진 정리 멈춤: 저장 함수가 예상한 운영 판과 다릅니다(item %, target %). Claude-master에 알리세요.', v_item, v_target
      using errcode = 'check_violation';
  end if;
end;
$guard$;

create table public.publish_hub_image_cleanup (
  id boolean primary key default true check (id),
  mode text not null default 'count' check (mode in ('off', 'count', 'delete')),
  version integer not null default 1 check (version >= 1),
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default now()
);
insert into public.publish_hub_image_cleanup (id) values (true);
alter table public.publish_hub_image_cleanup enable row level security;
revoke all on table public.publish_hub_image_cleanup from public, anon, authenticated, service_role;

-- 사진 경로 모으기: 배열(원문 images)이면 그 칸들, 객체(미리보기)면 images 배열과 image 객체. 플랫폼 이름에 기대지 않는다.
create function public.publish_hub_image_paths(p jsonb)
returns setof text
language sql
immutable
set search_path = ''
as $$
  select e ->> 'path'
    from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p
                                   when jsonb_typeof(p) = 'object' and jsonb_typeof(p -> 'images') = 'array' then p -> 'images'
                                   else '[]'::jsonb end) e
   where jsonb_typeof(e) = 'object' and jsonb_typeof(e -> 'path') = 'string'
  union
  select p -> 'image' ->> 'path'
   where jsonb_typeof(p) = 'object' and jsonb_typeof(p -> 'image') = 'object' and jsonb_typeof(p -> 'image' -> 'path') = 'string'
$$;

-- 쓰는 사진: 어느 원문(보관 포함)·어느 미리보기(모든 상태)에라도 있으면 true.
create function public.publish_hub_image_in_use(p_path text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.publish_hub_items i where exists (select 1 from public.publish_hub_image_paths(i.images) x where x = p_path))
      or exists (select 1 from public.publish_hub_targets t where exists (select 1 from public.publish_hub_image_paths(t.preview) x where x = p_path))
$$;

-- 보관함에 실제로 있는 경로만 돌려준다. storage나 버킷이 없으면 null(확인할 수 없음).
create function public.publish_hub_image_stored(p_paths text[])
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_has boolean;
  v text[];
begin
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    return null;
  end if;
  execute 'select exists (select 1 from storage.buckets b where b.id = ''publish-hub'')' into v_has;
  if not v_has then
    return null;
  end if;
  execute 'select coalesce(array_agg(o.name), ''{}''::text[]) from storage.objects o where o.bucket_id = ''publish-hub'' and o.name = any ($1)'
    into v using p_paths;
  return v;
end;
$$;

-- 저장하려는 사진 중 아직 어디에서도 안 쓰는 새 경로가 보관함에 없으면 true.
create function public.publish_hub_new_image_missing(p jsonb)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_new text[];
  v_have text[];
begin
  select coalesce(array_agg(distinct x), '{}'::text[]) into v_new
    from public.publish_hub_image_paths(p) x
   where not public.publish_hub_image_in_use(x);
  if cardinality(v_new) = 0 then
    return false;
  end if;
  v_have := public.publish_hub_image_stored(v_new);
  if v_have is null then
    return false;
  end if;
  return exists (select 1 from unnest(v_new) n where not (n = any (v_have)));
end;
$$;

-- 정리 후보(읽기만): 안 쓰는 hub/ 사진 중 올린 지 p_min_age_seconds가 지난 것, 오래된 순으로 p_limit개.
create function public.publish_hub_image_cleanup_candidates(p_min_age_seconds integer, p_limit integer)
returns table (name text, bytes bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_min_age_seconds is null or p_min_age_seconds < 86400 or p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'publish_hub_image_cleanup_candidates: 나이는 1일(86400초) 이상, 개수는 1~1000' using errcode = '22023';
  end if;
  if to_regclass('storage.objects') is null then
    return;
  end if;
  return query execute
    'select o.name::text, coalesce((o.metadata ->> ''size'')::bigint, 0)
       from storage.objects o
      where o.bucket_id = ''publish-hub''
        and o.name ~ ''^hub/[0-9a-f]{32}\.(jpg|png|webp|gif)$''
        and o.created_at < now() - make_interval(secs => $1)
        and not public.publish_hub_image_in_use(o.name)
      order by o.created_at, o.name
      limit $2'
    using p_min_age_seconds, p_limit;
end;
$$;

-- 지우기 직전 다시 확인: 그 사이 다시 쓰이게 된 경로를 빼고 돌려준다.
create function public.publish_hub_image_still_unused(p_paths text[])
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(x order by x), '{}'::text[])
    from (select distinct x from unnest(coalesce(p_paths, '{}'::text[])) x) d
   where x ~ '^hub/[0-9a-f]{32}\.(jpg|png|webp|gif)$' and not public.publish_hub_image_in_use(x)
$$;

-- 매일 정리가 읽는 모드(설정이 없으면 off).
create function public.publish_hub_image_cleanup_mode()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select c.mode from public.publish_hub_image_cleanup c where c.id), 'off')
$$;

-- 관리자 설정: 모드 바꾸기(판 번호 확인, 감사 기록).
create function public.publish_hub_set_image_cleanup_mode(p_actor_id uuid, p_mode text, p_expected_version integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_c public.publish_hub_image_cleanup%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_mode is null or p_mode not in ('off', 'count', 'delete') then
    return public.publish_hub_fail('INVALID_INPUT', '정리 방식은 끔·세기만·지우기 중 하나입니다.');
  end if;
  select * into v_c from public.publish_hub_image_cleanup c where c.id for update;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '사진 정리 설정이 없습니다.');
  end if;
  if p_expected_version is null or p_expected_version <> v_c.version then
    return public.publish_hub_fail('CONFLICT', '다른 곳에서 먼저 바꿨습니다. 새로 불러온 뒤 다시 해 주세요.');
  end if;
  update public.publish_hub_image_cleanup c
     set mode = p_mode, version = c.version + 1, updated_by = p_actor_id, updated_at = now()
   where c.id
  returning * into v_c;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'publish_hub.image_cleanup_mode', 'publish_hub_images', 'settings', jsonb_build_object('mode', p_mode));
  return jsonb_build_object('ok', true, 'mode', v_c.mode, 'version', v_c.version, 'updated_at', v_c.updated_at);
end;
$$;

-- 관리자 보기: 모드와 마지막 실행 기록(숫자만).
create function public.publish_hub_get_image_cleanup(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.publish_hub_image_cleanup%rowtype;
  v_last jsonb;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  select * into v_c from public.publish_hub_image_cleanup c where c.id;
  select a.detail || jsonb_build_object('at', a.created_at) into v_last
    from public.audit_events a
   where a.action = 'publish_hub.images_cleanup' and a.target_type = 'publish_hub_images'
   order by a.id desc
   limit 1;
  return jsonb_build_object('ok', true, 'mode', coalesce(v_c.mode, 'off'), 'version', v_c.version, 'updated_at', v_c.updated_at, 'last_run', v_last);
end;
$$;

-- 실행 기록 한 줄(숫자만).
create function public.publish_hub_record_image_cleanup(p_mode text, p_candidates integer, p_deleted integer, p_failed integer, p_bytes bigint)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_mode is null or p_mode not in ('count', 'delete')
     or p_candidates is null or p_candidates < 0 or p_deleted is null or p_deleted < 0
     or p_failed is null or p_failed < 0 or p_bytes is null or p_bytes < 0
     or p_deleted + p_failed > p_candidates or (p_mode = 'count' and p_deleted > 0) then
    raise exception 'publish_hub_record_image_cleanup: 값이 올바르지 않습니다' using errcode = '22023';
  end if;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (null, 'system', 'publish_hub.images_cleanup', 'publish_hub_images', 'daily',
          jsonb_build_object('mode', p_mode, 'candidates', p_candidates, 'deleted', p_deleted, 'failed', p_failed, 'bytes', p_bytes));
  return true;
end;
$$;

-- 저장 함수 두 개(운영 본문 + 확인 네 줄)
create or replace function public.publish_hub_save_item(
  p_actor_id uuid,
  p_item_id uuid,
  p_expected_version integer,
  p_title text,
  p_body_html text,
  p_summary text,
  p_tags text[],
  p_images jsonb,
  p_cover_index integer,
  p_link_url text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_title text := btrim(coalesce(p_title, ''));
  v_summary text := btrim(coalesce(p_summary, ''));
  v_body text := coalesce(p_body_html, '');
  v_tags text[];
  v_images jsonb := coalesce(p_images, '[]'::jsonb);
  v_link text := nullif(btrim(coalesce(p_link_url, '')), '');
  v_img jsonb;
  v_item public.publish_hub_items%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if char_length(v_title) not between 1 and 200 then
    return public.publish_hub_fail('INVALID_INPUT', '제목은 1~200자로 적어 주세요.');
  end if;
  if char_length(v_body) > 200000 then
    return public.publish_hub_fail('INVALID_INPUT', '본문이 너무 깁니다.');
  end if;
  if char_length(v_summary) > 300 then
    return public.publish_hub_fail('INVALID_INPUT', '짧은 소개는 300자까지입니다.');
  end if;
  -- 태그: 앞뒤 공백·빈 값·# 앞머리 정리, 겹침 제거(처음 순서 유지)
  select coalesce(array_agg(t order by first_pos), '{}') into v_tags
  from (
    select t, min(pos) first_pos
    from (select btrim(regexp_replace(x, '^#+', '')) t, pos from unnest(coalesce(p_tags, '{}'::text[])) with ordinality u(x, pos)) s
    where t <> ''
    group by t
  ) d;
  if cardinality(v_tags) > 30 or exists (select 1 from unnest(v_tags) t where char_length(t) > 30 or t ~ '[[:space:],#]') then
    return public.publish_hub_fail('INVALID_INPUT', '태그는 30개까지, 하나에 30자까지이고 띄어쓰기·쉼표·#은 넣을 수 없습니다.');
  end if;
  if jsonb_typeof(v_images) <> 'array' or jsonb_array_length(v_images) > 10 then
    return public.publish_hub_fail('INVALID_INPUT', '사진은 10장까지입니다.');
  end if;
  for v_img in select e from jsonb_array_elements(v_images) e loop
    if jsonb_typeof(v_img) <> 'object'
       or jsonb_typeof(v_img -> 'path') <> 'string'
       or (v_img ->> 'path') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]*$' or char_length(v_img ->> 'path') > 500
       or (v_img ->> 'path') ~ '(^|/)\.\.?(/|$)'
       or (v_img ? 'alt' and (jsonb_typeof(v_img -> 'alt') <> 'string' or char_length(v_img ->> 'alt') > 200))
       or exists (select 1 from jsonb_object_keys(v_img) k where k not in ('path', 'alt')) then
      return public.publish_hub_fail('INVALID_INPUT', '사진 정보가 올바르지 않습니다.');
    end if;
  end loop;
  -- 사진 정리(20261210130000): 아직 어디에서도 안 쓰는 새 사진은 보관함에 실제로 있어야 한다(정리된 사진으로 깨진 글 막기).
  if public.publish_hub_new_image_missing(v_images) then
    return public.publish_hub_fail('INVALID_INPUT', '사진이 정리되어 없습니다. 사진을 다시 올려 주세요.');
  end if;
  if p_cover_index is not null and (p_cover_index < 0 or p_cover_index >= jsonb_array_length(v_images)) then
    return public.publish_hub_fail('INVALID_INPUT', '대표 사진 번호가 사진 목록 밖입니다.');
  end if;
  if v_link is not null and (v_link !~ '^https://[^[:space:]]+$' or char_length(v_link) > 2000) then
    return public.publish_hub_fail('INVALID_INPUT', '원문 링크는 https 주소만 됩니다.');
  end if;

  if p_item_id is null then
    insert into public.publish_hub_items (title, body_html, summary, tags, images, cover_index, link_url, created_by, updated_by)
    values (v_title, v_body, v_summary, v_tags, v_images, p_cover_index, v_link, p_actor_id, p_actor_id)
    returning * into v_item;
    insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
    values (p_actor_id, 'admin', 'publish_hub.item_create', 'publish_hub_item', v_item.id::text, null);
  else
    select * into v_item from public.publish_hub_items i where i.id = p_item_id for update;
    if not found then
      return public.publish_hub_fail('NOT_FOUND', '원문을 찾을 수 없습니다.');
    end if;
    if v_item.archived_at is not null then
      return public.publish_hub_fail('INVALID_TRANSITION', '보관한 원문은 고칠 수 없습니다.');
    end if;
    if p_expected_version is null or p_expected_version <> v_item.version then
      return public.publish_hub_fail('CONFLICT', '다른 곳에서 먼저 고쳤습니다. 새로 불러온 뒤 다시 해 주세요.');
    end if;
    update public.publish_hub_items
       set title = v_title, body_html = v_body, summary = v_summary, tags = v_tags, images = v_images,
           cover_index = p_cover_index, link_url = v_link, version = version + 1, updated_by = p_actor_id, updated_at = now()
     where id = p_item_id
    returning * into v_item;
    insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
    values (p_actor_id, 'admin', 'publish_hub.item_update', 'publish_hub_item', v_item.id::text, jsonb_build_object('version', v_item.version));
  end if;
  return jsonb_build_object('ok', true, 'item', public.publish_hub_item_json(v_item));
end;
$$;

create or replace function public.publish_hub_save_target(
  p_actor_id uuid,
  p_item_id uuid,
  p_platform text,
  p_preview jsonb,
  p_expected_version integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_item public.publish_hub_items%rowtype;
  v_t public.publish_hub_targets%rowtype;
  v_preview jsonb := coalesce(p_preview, '{}'::jsonb);
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  if p_platform is null or p_platform not in ('wordpress', 'tistory', 'naver_blog', 'instagram', 'threads') then
    return public.publish_hub_fail('INVALID_INPUT', '모르는 플랫폼입니다.');
  end if;
  if jsonb_typeof(v_preview) <> 'object' or pg_column_size(v_preview) > 131072 then
    return public.publish_hub_fail('INVALID_INPUT', '미리보기 내용이 올바르지 않거나 너무 깁니다.');
  end if;
  -- 사진 정리(20261210130000): 아직 어디에서도 안 쓰는 새 사진은 보관함에 실제로 있어야 한다(정리된 사진으로 깨진 글 막기).
  if public.publish_hub_new_image_missing(v_preview) then
    return public.publish_hub_fail('INVALID_INPUT', '사진이 정리되어 없습니다. 사진을 다시 올려 주세요.');
  end if;
  select * into v_item from public.publish_hub_items i where i.id = p_item_id for update;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '원문을 찾을 수 없습니다.');
  end if;
  if v_item.archived_at is not null then
    return public.publish_hub_fail('INVALID_TRANSITION', '보관한 원문입니다.');
  end if;
  select * into v_t from public.publish_hub_targets t where t.item_id = p_item_id and t.platform = p_platform for update;
  if not found then
    insert into public.publish_hub_targets (item_id, platform, preview, created_by)
    values (p_item_id, p_platform, v_preview, p_actor_id)
    returning * into v_t;
  else
    if v_t.status not in ('draft', 'failed', 'cancelled') then
      return public.publish_hub_fail('INVALID_TRANSITION', '보내는 중이거나 이미 처리된 플랫폼은 미리보기를 고칠 수 없습니다.');
    end if;
    if p_expected_version is null or p_expected_version <> v_t.version then
      return public.publish_hub_fail('CONFLICT', '다른 곳에서 먼저 고쳤습니다. 새로 불러온 뒤 다시 해 주세요.');
    end if;
    -- 한 번 보낸 줄(final_attempts > resend_approvals)은 상태와 이유를 그대로 둔다(failed·cancelled 유지).
    -- draft로 바꾸면 발행 누름·다시 보내기 승인·닫기가 모두 막혀 갇히기 때문. 고친 뒤에는 "다시 보내기 승인"으로 보낸다.
    update public.publish_hub_targets
       set preview = v_preview,
           status = case when v_t.final_attempts > v_t.resend_approvals then v_t.status else 'draft' end,
           error_code = case when v_t.final_attempts > v_t.resend_approvals then v_t.error_code else null end,
           error_message = case when v_t.final_attempts > v_t.resend_approvals then v_t.error_message else null end,
           version = version + 1, updated_at = now()
     where id = v_t.id
    returning * into v_t;
  end if;
  return jsonb_build_object('ok', true, 'target', public.publish_hub_target_json(v_t));
end;
$$;

revoke all on function public.publish_hub_image_paths(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_image_in_use(text) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_image_stored(text[]) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_new_image_missing(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_image_cleanup_candidates(integer, integer) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_image_still_unused(text[]) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_image_cleanup_mode() from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_set_image_cleanup_mode(uuid, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_get_image_cleanup(uuid) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_record_image_cleanup(text, integer, integer, integer, bigint) from public, anon, authenticated, service_role;
grant execute on function public.publish_hub_image_cleanup_candidates(integer, integer) to service_role;
grant execute on function public.publish_hub_image_still_unused(text[]) to service_role;
grant execute on function public.publish_hub_image_cleanup_mode() to service_role;
grant execute on function public.publish_hub_set_image_cleanup_mode(uuid, text, integer) to service_role;
grant execute on function public.publish_hub_get_image_cleanup(uuid) to service_role;
grant execute on function public.publish_hub_record_image_cleanup(text, integer, integer, integer, bigint) to service_role;
commit;
