-- 20261207140000_library_owner_scope.sql 되돌리기: 승인 관리자끼리 다시 모두 보이게(v1 정책·통계 함수 그대로).
-- 서버 코드(core.ts 본인 확인)는 그대로 두어도 된다(본인 것만 보이는 쪽으로 더 좁을 뿐). 행·파일은 건드리지 않는다.
begin;

drop policy if exists library_items_owner_read on public.library_items;
drop policy if exists library_items_admin_read on public.library_items;
create policy library_items_admin_read on public.library_items for select to authenticated
  using ((select private.is_distribution_admin()));

drop index if exists public.library_items_owner_idx;

create or replace function public.library_stats()
returns table (all_count bigint, general_count bigint, reference_count bigint, trash_count bigint, pending_count bigint,
  used_bytes bigint, quota_bytes bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    count(*) filter (where status = 'ready' and deleted_at is null),
    count(*) filter (where status = 'ready' and deleted_at is null and section = 'general'),
    count(*) filter (where status = 'ready' and deleted_at is null and section = 'reference'),
    count(*) filter (where deleted_at is not null),
    count(*) filter (where status = 'pending'),
    coalesce(sum(byte_size), 0)::bigint,
    public.library_quota_bytes()
  from public.library_items;
$$;
revoke all on function public.library_stats() from public, anon;
grant execute on function public.library_stats() to authenticated, service_role;

commit;

select 'library_owner_scope_rolled_back' as result;
