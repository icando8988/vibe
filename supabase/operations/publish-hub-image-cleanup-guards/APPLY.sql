-- 사진 정리 안전장치 APPLY: migration 20261210150000_publish_hub_image_cleanup_guards.sql 바이트 그대로. 사진 정리 APPLY(20261210130000) 뒤에만.
begin;
-- =====================================================================
-- 허브 사진 정리 안전장치 3건(Claude-backend, 2026-12-10, Codex-master msg_4be6f4f1d3bc). 20261210130000 위에 얹는다.
-- 1. 하루 총량(R2, Codex-test 검수 반영): 날짜별 몫 표 publish_hub_image_cleanup_quota. 지우기 직전 다시 확인(still_unused)이
--    배타 잠금과 행 잠금 아래에서 남은 몫만큼만 경로를 돌려주고 그 수를 먼저 예약한다. 겹친 실행·지우기 실패·다시 시도에도
--    하루(UTC) 예약 합이 500을 넘지 않고, 지운 수는 예약 수를 넘지 않는다. used_today()는 서버가 후보 수를 줄이는 참고값.
-- 2. 다시 확인과 지우기 사이 틈: 다시 확인(still_unused)이 배타 권고 잠금을 잡고, 고른 경로를 publish_hub_image_deleting에 표시한다.
--    저장 확인(new_image_missing)은 공유 잠금을 트랜잭션 끝까지 쥐고, 표시된 경로는 없는 사진으로 보고 거절한다.
--    그래서 확인 중에 진행 중이던 저장은 먼저 끝나 "쓰는 사진"으로 보이고, 확인 뒤의 저장은 거절된다.
-- 3. 세기 모드 전체 수: 상한 없이 후보 전체 수와 크기를 세는 함수.
-- 저장 함수(save_item·save_target)는 바꾸지 않는다(new_image_missing만 다시 만듦). 멈춤: 앞 migration 없음·이미 적용·두 함수 본문이 예상과 다름.
-- =====================================================================
do $guard$
begin
  if to_regclass('public.publish_hub_image_cleanup') is null or to_regprocedure('public.publish_hub_new_image_missing(jsonb)') is null then
    raise exception '사진 정리 안전장치 멈춤: 사진 정리(20261210130000)가 먼저 적용되어야 합니다.' using errcode = 'check_violation';
  end if;
  if to_regclass('public.publish_hub_image_deleting') is not null or to_regclass('public.publish_hub_image_cleanup_quota') is not null
     or to_regprocedure('public.publish_hub_image_cleanup_totals(integer)') is not null or to_regprocedure('public.publish_hub_image_cleanup_used_today()') is not null then
    raise exception '사진 정리 안전장치 멈춤: 이미 적용되어 있습니다.' using errcode = 'check_violation';
  end if;
  if (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_new_image_missing(jsonb)')) is distinct from '863ca20a0a97f44a6e69374aaeae0eb7'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.publish_hub_image_still_unused(text[])')) is distinct from '59aa232d05e63913b2730f4fa1bb3db6' then
    raise exception '사진 정리 안전장치 멈춤: 정리 함수 본문이 예상과 다릅니다. Codex-master에 알리세요.' using errcode = 'check_violation';
  end if;
end;
$guard$;

create table public.publish_hub_image_deleting (
  name text primary key check (name ~ '^hub/[0-9a-f]{32}\.(jpg|png|webp|gif)$'),
  marked_at timestamptz not null default now()
);
alter table public.publish_hub_image_deleting enable row level security;
revoke all on table public.publish_hub_image_deleting from public, anon, authenticated, service_role;

create table public.publish_hub_image_cleanup_quota (
  day date primary key,
  reserved integer not null default 0 check (reserved between 0 and 500),
  updated_at timestamptz not null default now()
);
alter table public.publish_hub_image_cleanup_quota enable row level security;
revoke all on table public.publish_hub_image_cleanup_quota from public, anon, authenticated, service_role;

create or replace function public.publish_hub_new_image_missing(p jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_new text[];
  v_have text[];
begin
  -- 안전장치(20261210150000): 정리의 다시 확인(배타 잠금)과 겹치지 않게 공유 잠금을 트랜잭션 끝까지 쥔다.
  perform pg_advisory_xact_lock_shared(4242, 1);
  select coalesce(array_agg(distinct x), '{}'::text[]) into v_new
    from public.publish_hub_image_paths(p) x
   where not public.publish_hub_image_in_use(x);
  if cardinality(v_new) = 0 then
    return false;
  end if;
  -- 지우려고 표시해 둔 사진은 보관함에 아직 있어도 없는 것으로 본다.
  if exists (select 1 from public.publish_hub_image_deleting d where d.name = any (v_new)) then
    return true;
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
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v text[];
  v_day date := (now() at time zone 'UTC')::date;
  v_used integer;
begin
  -- 배타 잠금: 진행 중인 저장(공유 잠금)이 끝난 뒤에 확인한다. 고른 경로는 "지우는 중"으로 표시해 이후 저장이 거절되게 한다.
  perform pg_advisory_xact_lock(4242, 1);
  delete from public.publish_hub_image_deleting d where d.marked_at < now() - interval '1 day';
  delete from public.publish_hub_image_cleanup_quota q where q.day < v_day - 7;
  -- 하루 몫(UTC 날짜별 500): 행을 잠그고 남은 몫만큼만 고른 뒤 그 수를 먼저 예약한다.
  -- 예약은 지우기가 실패해도 돌려주지 않는다(겹친 실행·실패·다시 시도에도 하루 합이 상한을 넘지 않음).
  insert into public.publish_hub_image_cleanup_quota (day) values (v_day) on conflict (day) do nothing;
  select q.reserved into v_used from public.publish_hub_image_cleanup_quota q where q.day = v_day for update;
  select coalesce(array_agg(x order by x), '{}'::text[]) into v
    from (select x
            from (select distinct x from unnest(coalesce(p_paths, '{}'::text[])) x) s
           where x ~ '^hub/[0-9a-f]{32}\.(jpg|png|webp|gif)$' and not public.publish_hub_image_in_use(x)
           order by x
           limit greatest(0, 500 - v_used)) t;
  update public.publish_hub_image_cleanup_quota q set reserved = q.reserved + cardinality(v), updated_at = now() where q.day = v_day;
  insert into public.publish_hub_image_deleting (name) select unnest(v)
  on conflict (name) do update set marked_at = now();
  return v;
end;
$$;

-- 오늘(UTC) 예약된 수(지운 수 이상). 서버가 후보 수를 줄이는 참고값, 실제 상한은 still_unused가 지킨다.
create function public.publish_hub_image_cleanup_used_today()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select q.reserved from public.publish_hub_image_cleanup_quota q where q.day = (now() at time zone 'UTC')::date), 0)
$$;

-- 세기 모드: 후보 전체 수와 크기(상한 없음). storage가 없으면 0, 0.
create function public.publish_hub_image_cleanup_totals(p_min_age_seconds integer)
returns table (candidates bigint, bytes bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_min_age_seconds is null or p_min_age_seconds < 86400 then
    raise exception 'publish_hub_image_cleanup_totals: 나이는 1일(86400초) 이상' using errcode = '22023';
  end if;
  if to_regclass('storage.objects') is null then
    return query select 0::bigint, 0::bigint;
    return;
  end if;
  return query execute
    'select count(*)::bigint, coalesce(sum(coalesce((o.metadata ->> ''size'')::bigint, 0)), 0)::bigint
       from storage.objects o
      where o.bucket_id = ''publish-hub''
        and o.name ~ ''^hub/[0-9a-f]{32}\.(jpg|png|webp|gif)$''
        and o.created_at < now() - make_interval(secs => $1)
        and not public.publish_hub_image_in_use(o.name)'
    using p_min_age_seconds;
end;
$$;

revoke all on function public.publish_hub_image_cleanup_used_today() from public, anon, authenticated, service_role;
grant execute on function public.publish_hub_image_cleanup_used_today() to service_role;
revoke all on function public.publish_hub_image_cleanup_totals(integer) from public, anon, authenticated, service_role;
grant execute on function public.publish_hub_image_cleanup_totals(integer) to service_role;
revoke all on function public.publish_hub_new_image_missing(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.publish_hub_image_still_unused(text[]) from public, anon, authenticated, service_role;
grant execute on function public.publish_hub_image_still_unused(text[]) to service_role;
commit;
