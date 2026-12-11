-- 최신콘텐츠 R4(쓰레드 게시 시각 190000 + 공개 후보 190100 + 자동 노출·노출 중지 20261212100000 + 홈 단추 글자 칸 20261212100100) — POSTCHECK(읽기만, 한 줄)
-- 생성: Claude-back gen-latest-ops-r4(2026-12-12). 직접 고치지 말고 migration을 고친 뒤 다시 만든다.
-- ok = 구조·지문·권한 모두 맞음.
--  공개 후보는 service_role만, 관리자 목록·노출 변경은 authenticated만(함수 안에서 승인 관리자 다시 확인), 그 밖 보조 함수·표는 아무 역할도 직접 못 씀.
with x as (select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'threads_posts' and column_name = 'published_at') as has_col,
  (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'threads_posts' and t.tgname = 'threads_posts_published_at_stamp' and not t.tgisinternal) as has_trg,
  -- 쓰레드 시각 트리거: tgtype 23 = ROW(1) + BEFORE(2) + INSERT(4) + UPDATE(16), 인자·UPDATE OF 열·WHEN 없음
  (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'threads_posts' and c.relkind = 'r' and t.tgname = 'threads_posts_published_at_stamp' and not t.tgisinternal
       and t.tgfoid = to_regprocedure('public.threads_posts_published_at_stamp()')::oid
       and t.tgtype = 23 and t.tgnargs = 0 and cardinality(t.tgattr::int2[]) = 0 and t.tgqual is null) as fp_trg,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'threads_posts_published_at_stamp') as has_stamp,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'latest_content_admin') as has_admin,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'latest_content_candidates') as has_cand,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'private' and c.relname = 'latest_content_hidden') as has_hid,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'private' and c.relname = 'latest_content_visibility_events') as has_ev,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'latest_content_events_guard') as has_evguard,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'latest_content_url_key') as has_urlkey,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'latest_content_is_hidden') as has_ishidden,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'latest_content_assert_admin') as has_assert,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'latest_content_rows') as has_rows,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'latest_content_admin_list') as has_list,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'latest_content_admin_set_hidden') as has_set,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'threads_posts_published_at_stamp'
     and pg_get_function_identity_arguments(p.oid) = '' and md5(replace(p.prosrc, chr(13), '')) = 'c1a4380c608bba866982213f012b66e1') as fp_stamp,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'latest_content_admin'
     and pg_get_function_identity_arguments(p.oid) = 'p_user uuid' and p.prosecdef and md5(replace(p.prosrc, chr(13), '')) = '48a208ef0b1397addba2c53ab3238da0') as fp_admin,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'latest_content_candidates'
     and pg_get_function_identity_arguments(p.oid) = 'p_channel text, p_limit integer' and p.prosecdef and md5(replace(p.prosrc, chr(13), '')) = 'c1d66d5af44fb9be4e244931190170e9') as fp_cand,
  (case when (select string_agg(column_name || ':' || data_type || ':' || is_nullable, ',' order by ordinal_position)
     from information_schema.columns where table_schema = 'private' and table_name = 'latest_content_hidden') = 'channel:text:NO,source:text:NO,ref:text:NO,url:text:NO,url_key:text:YES,hidden_by:uuid:NO,hidden_at:timestamp with time zone:NO' then 1 else 0 end) as fp_hid,
  (case when (select string_agg(column_name || ':' || data_type || ':' || is_nullable, ',' order by ordinal_position)
     from information_schema.columns where table_schema = 'private' and table_name = 'latest_content_visibility_events') = 'id:bigint:NO,action:text:NO,channel:text:NO,source:text:NO,ref:text:NO,url:text:YES,actor_id:uuid:NO,created_at:timestamp with time zone:NO' then 1 else 0 end) as fp_ev,
  -- 감사 표 트리거: 27 = ROW(1) + BEFORE(2) + DELETE(8) + UPDATE(16), 34 = BEFORE(2) + TRUNCATE(32)(문장 단위)
  (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'private' and c.relname = 'latest_content_visibility_events' and c.relkind = 'r' and t.tgname = 'latest_content_events_append_only' and not t.tgisinternal
       and t.tgfoid = to_regprocedure('private.latest_content_events_guard()')::oid
       and t.tgtype = 27 and t.tgnargs = 0 and cardinality(t.tgattr::int2[]) = 0 and t.tgqual is null) as fp_evtrg1,
  (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'private' and c.relname = 'latest_content_visibility_events' and c.relkind = 'r' and t.tgname = 'latest_content_events_no_truncate' and not t.tgisinternal
       and t.tgfoid = to_regprocedure('private.latest_content_events_guard()')::oid
       and t.tgtype = 34 and t.tgnargs = 0 and cardinality(t.tgattr::int2[]) = 0 and t.tgqual is null) as fp_evtrg2,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'latest_content_events_guard'
     and pg_get_function_identity_arguments(p.oid) = '' and md5(replace(p.prosrc, chr(13), '')) = '360ed4a2f9e514a76235a3cb4f79cc9b') as fp_evguard,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'latest_content_url_key'
     and pg_get_function_identity_arguments(p.oid) = 'p_url text' and md5(replace(p.prosrc, chr(13), '')) = '50039fe2f0101768576a5b70118b7208') as fp_urlkey,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'latest_content_is_hidden'
     and pg_get_function_identity_arguments(p.oid) = 'p_channel text, p_source text, p_ref text, p_url text' and p.prosecdef and md5(replace(p.prosrc, chr(13), '')) = '3e7c4338bde01a2dcfa435fd25d69708') as fp_ishidden,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'latest_content_assert_admin'
     and pg_get_function_identity_arguments(p.oid) = '' and p.prosecdef and md5(replace(p.prosrc, chr(13), '')) = '6bdaac241542f1617c058dc879c7cc6d') as fp_assert,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'latest_content_rows'
     and pg_get_function_identity_arguments(p.oid) = 'p_channel text, p_mode text, p_limit integer, p_offset integer, p_source text, p_ref text' and p.prosecdef and md5(replace(p.prosrc, chr(13), '')) = '073dc6a61744b161c9972f62bdc7900b') as fp_rows,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'latest_content_admin_list'
     and pg_get_function_identity_arguments(p.oid) = 'p_channel text, p_mode text, p_hidden_offset integer' and p.prosecdef and md5(replace(p.prosrc, chr(13), '')) = '40045f9ba09b5cfd872985502ce9b027') as fp_list,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'latest_content_admin_set_hidden'
     and pg_get_function_identity_arguments(p.oid) = 'p_channel text, p_source text, p_ref text, p_hidden boolean' and p.prosecdef and md5(replace(p.prosrc, chr(13), '')) = 'adaef201120906832f6c61c0bfe26117') as fp_set,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'home_content_check'
     and pg_get_function_identity_arguments(p.oid) = 'p jsonb' and md5(replace(p.prosrc, chr(13), '')) = '5a7f38c607153e8cb8070e33790ad8de') as fp_home_old,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'home_content_check'
     and pg_get_function_identity_arguments(p.oid) = 'p jsonb' and md5(replace(p.prosrc, chr(13), '')) = '815efd2fb27b976f57d3ea8199b5c1e5') as fp_home_new
), g as (
  select
    not has_function_privilege('anon', 'public.latest_content_candidates(text, integer)', 'EXECUTE')
      and not has_function_privilege('authenticated', 'public.latest_content_candidates(text, integer)', 'EXECUTE')
      and has_function_privilege('service_role', 'public.latest_content_candidates(text, integer)', 'EXECUTE') as cand_ok,
    not has_function_privilege('anon', 'public.latest_content_admin_list(text, text, integer)', 'EXECUTE')
      and has_function_privilege('authenticated', 'public.latest_content_admin_list(text, text, integer)', 'EXECUTE')
      and not has_function_privilege('service_role', 'public.latest_content_admin_list(text, text, integer)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.latest_content_admin_set_hidden(text, text, text, boolean)', 'EXECUTE')
      and has_function_privilege('authenticated', 'public.latest_content_admin_set_hidden(text, text, text, boolean)', 'EXECUTE')
      and not has_function_privilege('service_role', 'public.latest_content_admin_set_hidden(text, text, text, boolean)', 'EXECUTE') as admin_fn_ok,
    not exists (
      select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
        (values ('private.latest_content_admin(uuid)'), ('public.threads_posts_published_at_stamp()'), ('private.latest_content_events_guard()'),
                ('private.latest_content_url_key(text)'), ('private.latest_content_is_hidden(text, text, text, text)'), ('private.latest_content_assert_admin()'),
                ('private.latest_content_rows(text, text, integer, integer, text, text)')) f(fn)
       where has_function_privilege(r.role, f.fn, 'EXECUTE')) as helpers_closed,
    not exists (
      select 1 from (values ('anon'), ('authenticated'), ('service_role')) r(role),
        (values ('private.latest_content_hidden'), ('private.latest_content_visibility_events')) t(tbl),
        (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(priv)
       where has_table_privilege(r.role, t.tbl, p.priv)) as tables_closed,
    (select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'private' and c.relname in ('latest_content_hidden', 'latest_content_visibility_events')) as rls_on,
    (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where t.tgenabled = 'O' and not t.tgisinternal
        and ((c.relname = 'threads_posts' and t.tgname = 'threads_posts_published_at_stamp')
          or (c.relname = 'latest_content_visibility_events' and t.tgname in ('latest_content_events_append_only', 'latest_content_events_no_truncate')))) = 3 as trg_on
)
select
  (has_col = 1 and has_trg = 1 and has_stamp = 1 and has_admin = 1 and has_cand = 1 and has_hid = 1 and has_ev = 1 and has_evguard = 1 and has_urlkey = 1 and has_ishidden = 1 and has_assert = 1 and has_rows = 1 and has_list = 1 and has_set = 1 and fp_trg = 1 and fp_stamp = 1 and fp_admin = 1 and fp_cand = 1 and fp_hid = 1 and fp_ev = 1 and fp_evtrg1 = 1 and fp_evtrg2 = 1 and fp_evguard = 1 and fp_urlkey = 1 and fp_ishidden = 1 and fp_assert = 1 and fp_rows = 1 and fp_list = 1 and fp_set = 1 and fp_home_new = 1 and cand_ok and admin_fn_ok and helpers_closed and tables_closed and coalesce(rls_on, false) and trg_on) as ok,
  (select count(*) from public.threads_posts where published_at is not null) as threads_times_lost_on_rollback,
  (select count(*) from private.latest_content_hidden) as hidden_rows_lost_on_rollback,
  ((select content -> 'hero' from private.home_content) ? 'ctaLabel') as home_has_cta_label
from x, g;
