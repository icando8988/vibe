-- 자료실 계정별로 나누기 — 적용 전 읽기 전용 확인(한 줄). BE-LIBRARY-OWNER-SCOPE, 2026-12-07
-- 아무것도 바꾸지 않는다. 기대값: v2_applied 1(자료실 v2 migration 20261207130000 먼저), old_policy 1, new_policy 0,
--   rows_total = 지금 자료 수, rows_no_owner 0, owners = 올린 계정 수, approved_admins = 승인 관리자 수.
-- owners가 2 이상이면: 적용 뒤 각자 자기 것만 보인다(지금은 서로 보임) — 주인님께 미리 알리기.
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'library_items' and column_name = 'kind_rank') as v2_applied,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'library_items' and policyname = 'library_items_admin_read') as old_policy,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'library_items' and policyname = 'library_items_owner_read') as new_policy,
  (select count(*) from public.library_items) as rows_total,
  (select count(*) from public.library_items where uploaded_by is null) as rows_no_owner,
  (select count(distinct uploaded_by) from public.library_items) as owners,
  (select count(*) from public.role_assignments ra join public.profiles p on p.id = ra.user_id
     where ra.role = 'admin' and p.approval_status = 'approved') as approved_admins;
