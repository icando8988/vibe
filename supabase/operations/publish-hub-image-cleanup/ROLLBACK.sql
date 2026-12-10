-- 허브 사진 정리 ROLLBACK: 새 표·함수를 지우고 저장 함수 두 개를 운영 판(20261209220000 본문)으로 되돌린다.
-- 멈춤: 적용된 상태(새 판 지문)가 아니면. 감사 기록(audit_events) 줄은 남긴다. 보관함 사진은 건드리지 않는다.
begin;
do $guard$
declare
  v_item text;
  v_target text;
begin
  select md5(replace(p.prosrc, chr(13), '')) into v_item from pg_proc p where p.oid = to_regprocedure('public.publish_hub_save_item(uuid, uuid, integer, text, text, text, text[], jsonb, integer, text)');
  select md5(replace(p.prosrc, chr(13), '')) into v_target from pg_proc p where p.oid = to_regprocedure('public.publish_hub_save_target(uuid, uuid, text, jsonb, integer)');
  if v_item is distinct from '865d97c8df25cd47ac4f748240b1cdb9' or v_target is distinct from 'd4907cad39c230b71c8b5325a2e3423d' or to_regclass('public.publish_hub_image_cleanup') is null then
    raise exception '허브 사진 정리 ROLLBACK 멈춤: 적용된 상태가 아닙니다(item %, target %).', v_item, v_target using errcode = 'check_violation';
  end if;
end;
$guard$;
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

drop function public.publish_hub_image_cleanup_candidates(integer, integer);
drop function public.publish_hub_image_still_unused(text[]);
drop function public.publish_hub_image_cleanup_mode();
drop function public.publish_hub_set_image_cleanup_mode(uuid, text, integer);
drop function public.publish_hub_get_image_cleanup(uuid);
drop function public.publish_hub_record_image_cleanup(text, integer, integer, integer, bigint);
drop function public.publish_hub_image_paths(jsonb);
drop function public.publish_hub_image_in_use(text);
drop function public.publish_hub_image_stored(text[]);
drop function public.publish_hub_new_image_missing(jsonb);
drop table public.publish_hub_image_cleanup;
commit;
