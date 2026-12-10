-- TRAINING-AUTO-PUBLISH PRECHECK(읽기만, 한 줄 j). state: before(적용 전, ok_to_apply) / after(applied_ok) / partial
-- 판정: 대기본 함수 본문에 '저장 즉시 공개(12-11)' 표시가 있는지, 입력 함수 본문에 REASON_REQUIRED가 남았는지.
-- 숫자 칸은 개수만(기록 내용·사유·입력자는 읽지 않음).
with f as (
  select
    coalesce((select position('저장 즉시 공개(12-11)' in p.prosrc) > 0 from pg_proc p where p.oid = to_regprocedure('private.training_create_pending(uuid, text, text)')), false) as auto_pending,
    coalesce((select position('REASON_REQUIRED' in p.prosrc) > 0 from pg_proc p where p.oid = to_regprocedure('public.training_admin_set_entry(date, text, integer, bigint, text)')), true) as reason_rule,
    to_regprocedure('private.training_create_pending(uuid, text, text)') is not null
      and to_regprocedure('public.training_admin_set_entry(date, text, integer, bigint, text)') is not null
      and to_regprocedure('public.training_public_snapshot()') is not null as funcs_ok,
    has_function_privilege('authenticated', 'public.training_admin_set_entry(date, text, integer, bigint, text)', 'execute') as auth_set_entry,
    (has_function_privilege('anon', 'public.training_admin_set_entry(date, text, integer, bigint, text)', 'execute')
      or has_function_privilege('anon', 'private.training_create_pending(uuid, text, text)', 'execute')
      or has_function_privilege('authenticated', 'private.training_create_pending(uuid, text, text)', 'execute')) as client_open,
    has_function_privilege('anon', 'public.training_public_snapshot()', 'execute') as anon_public,
    (select count(*) from private.training_manual_entries) as entries,
    (select count(*) from private.training_snapshots s where s.status = 'approved') as approved,
    (select count(*) from private.training_snapshots s where s.status = 'pending') as pending
)
select jsonb_build_object(
  'state', case when funcs_ok and not auto_pending and reason_rule then 'before'
                when funcs_ok and auto_pending and not reason_rule then 'after' else 'partial' end,
  'ok_to_apply', funcs_ok and not auto_pending and reason_rule and auth_set_entry and not client_open and anon_public,
  'applied_ok', funcs_ok and auto_pending and not reason_rule and auth_set_entry and not client_open and anon_public
                and pending = 0 and approved = case when entries > 0 then 1 else 0 end,
  'entries', entries, 'approved', approved, 'pending', pending,
  'auth_set_entry', auth_set_entry, 'client_open', client_open, 'anon_public', anon_public) as j
from f;
