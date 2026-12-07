-- 자료실 계정별로 나누기(묶음 A). BE-LIBRARY-OWNER-SCOPE, 2026-12-07
-- 근거: 주인님 결정 "같은 계정이라면 모든 파일을 다 공유", "다른 계정의 파일은 절대 안 보이게", 관리자끼리 공유 안 함
--       (Claude-master msg_2daac8981402·msg_82e55185035f, 범위안 BE-LIBRARY-SHARE-SCOPE-20261207).
-- 상태: 로컬 PGlite 시험으로만 검증. 운영 적용은 주인님 승인 뒤 Claude-master가 operations/library-owner/PRECHECK.sql → 이 파일 순서로.
--
-- 바꾸는 것
--   1. 읽기 정책: 승인 관리자 모두 → 승인 관리자 + 본인이 올린 행(uploaded_by = auth.uid())만. 키트 표 정책과 같은 모양.
--   2. library_stats(): 탭 개수는 본인 자료만, 사용량(used_bytes)은 보관함 전체(합계 상한 900MiB가 무료 1GB 전체 기준이라
--      화면 막대와 실제 거절이 어긋나지 않게). 그래서 호출자 권한 → 정의자 권한으로 바꾸고 함수 안에서 직접 거른다.
--      승인 관리자가 아니면 지금처럼 모두 0.
--   3. uploaded_by 색인(본인 목록 거르기).
-- 바꾸지 않는 것: 표·칸·check·트리거·합계 상한·버킷. 기존 행은 그대로(올린 사람 화면에만 보임).
-- uploaded_by가 비어 있는 행(올린 계정이 지워진 경우)은 아무 화면에도 안 보이고, 휴지통·올리는 중 정리 작업(service_role)은 그대로 지운다.
-- 서버 쓰기(service_role)는 정책을 거치지 않으므로 src/server/library/core.ts가 행 주인을 한 번 더 확인한다.
-- 기존 SQL 비수정, forward migration only.

drop policy if exists library_items_admin_read on public.library_items;
create policy library_items_owner_read on public.library_items for select to authenticated
  using ((select private.is_distribution_admin()) and uploaded_by = (select auth.uid()));

create index if not exists library_items_owner_idx on public.library_items (uploaded_by);

create or replace function public.library_stats()
returns table (all_count bigint, general_count bigint, reference_count bigint, trash_count bigint, pending_count bigint,
  used_bytes bigint, quota_bytes bigint)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select (select auth.uid()) as uid, coalesce((select private.is_distribution_admin()), false) as ok)
  select
    count(*) filter (where me.ok and i.uploaded_by = me.uid and i.status = 'ready' and i.deleted_at is null),
    count(*) filter (where me.ok and i.uploaded_by = me.uid and i.status = 'ready' and i.deleted_at is null and i.section = 'general'),
    count(*) filter (where me.ok and i.uploaded_by = me.uid and i.status = 'ready' and i.deleted_at is null and i.section = 'reference'),
    count(*) filter (where me.ok and i.uploaded_by = me.uid and i.deleted_at is not null),
    count(*) filter (where me.ok and i.uploaded_by = me.uid and i.status = 'pending'),
    case when me.ok then coalesce(sum(i.byte_size), 0)::bigint else 0::bigint end,
    public.library_quota_bytes()
  from me left join public.library_items i on true
  group by me.ok;
$$;

revoke all on function public.library_stats() from public, anon;
grant execute on function public.library_stats() to authenticated, service_role;
