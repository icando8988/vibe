-- 사진 정리 안전장치 ROLLBACK: 두 함수를 20261210130000 본문으로 되돌리고 새 표 둘·함수 둘을 지운다. 적용된 상태가 아니면 멈춤. 사진 정리 자체는 그대로.
begin;
do $guard$
begin
  if to_regclass('public.publish_hub_kit_links') is not null then
    raise exception '사진 정리 안전장치 ROLLBACK 멈춤: 공통 원문(publish-hub-common-source)을 먼저 되돌려야 합니다.' using errcode = 'check_violation';
  end if;
  if (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_new_image_missing(jsonb)')) is distinct from '605d65ffbc83ca596fb314c95dd4cb3a'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_image_still_unused(text[])')) is distinct from '154ce470f27fabfcd779b56bf5d172ed'
     or to_regclass('public.publish_hub_image_deleting') is null or to_regclass('public.publish_hub_image_cleanup_quota') is null then
    raise exception '사진 정리 안전장치 ROLLBACK 멈춤: 적용된 상태가 아닙니다.' using errcode = 'check_violation';
  end if;
end;
$guard$;
create or replace function public.publish_hub_new_image_missing(p jsonb)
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

create or replace function public.publish_hub_image_still_unused(p_paths text[])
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

drop function public.publish_hub_image_cleanup_used_today();
drop function public.publish_hub_image_cleanup_totals(integer);
drop table public.publish_hub_image_deleting;
drop table public.publish_hub_image_cleanup_quota;
revoke all on function public.publish_hub_new_image_missing(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_image_still_unused(text[]) from public, anon, authenticated, service_role;
grant execute on function public.publish_hub_image_still_unused(text[]) to service_role;
commit;
