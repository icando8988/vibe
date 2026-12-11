-- 최신콘텐츠 R4(쓰레드 게시 시각 190000 + 공개 후보 190100 + 자동 노출·노출 중지 20261212100000 + 홈 단추 글자 칸 20261212100100) — PRECHECK(읽기만, 한 줄)
-- 생성: Claude-back gen-latest-ops-r4(2026-12-12). 직접 고치지 말고 migration을 고친 뒤 다시 만든다.
-- state: before(새 것 하나도 없고 홈 검사 함수가 옛 본문) / after(모두 있고 지문 같음) / partial(그 밖 — 멈추고 보고)
-- ok_to_apply = before이고 앞 묶음(키트 표·허브 표·역할 표·홈 편집·publish_hub_html_to_text) 있음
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
)
select
  case when has_col + has_trg + has_stamp + has_admin + has_cand + has_hid + has_ev + has_evguard + has_urlkey + has_ishidden + has_assert + has_rows + has_list + has_set = 0 and fp_home_old = 1 then 'before'
       when has_col = 1 and has_trg = 1 and has_stamp = 1 and has_admin = 1 and has_cand = 1 and has_hid = 1 and has_ev = 1 and has_evguard = 1 and has_urlkey = 1 and has_ishidden = 1 and has_assert = 1 and has_rows = 1 and has_list = 1 and has_set = 1 and fp_trg = 1 and fp_stamp = 1 and fp_admin = 1 and fp_cand = 1 and fp_hid = 1 and fp_ev = 1 and fp_evtrg1 = 1 and fp_evtrg2 = 1 and fp_evguard = 1 and fp_urlkey = 1 and fp_ishidden = 1 and fp_assert = 1 and fp_rows = 1 and fp_list = 1 and fp_set = 1 and fp_home_new = 1 then 'after'
       else 'partial' end as state,
  (
    to_regclass('public.threads_posts') is not null and to_regclass('public.insta_posts') is not null
    and to_regclass('public.cns_insta_posts') is not null and to_regclass('public.wba_posts') is not null
    and to_regclass('public.publish_hub_targets') is not null and to_regclass('public.publish_hub_items') is not null
    and to_regclass('public.role_assignments') is not null and to_regclass('public.profiles') is not null
    and to_regclass('private.home_content') is not null
    and to_regprocedure('public.publish_hub_html_to_text(text)') is not null
    and to_regprocedure('private.is_distribution_admin()') is not null
    and to_regprocedure('private.home_content_text_ok(jsonb, integer, integer)') is not null
    and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'wba_posts' and column_name in ('blog_ref', 'remote_url', 'published_at', 'excerpt', 'html')) = 5
    and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'threads_posts' and column_name in ('threads_post_id', 'threads_permalink', 'content')) = 3
  ) as prerequisites_ok,
  (has_col + has_trg + has_stamp + has_admin + has_cand + has_hid + has_ev + has_evguard + has_urlkey + has_ishidden + has_assert + has_rows + has_list + has_set = 0 and fp_home_old = 1 and (
    to_regclass('public.threads_posts') is not null and to_regclass('public.insta_posts') is not null
    and to_regclass('public.cns_insta_posts') is not null and to_regclass('public.wba_posts') is not null
    and to_regclass('public.publish_hub_targets') is not null and to_regclass('public.publish_hub_items') is not null
    and to_regclass('public.role_assignments') is not null and to_regclass('public.profiles') is not null
    and to_regclass('private.home_content') is not null
    and to_regprocedure('public.publish_hub_html_to_text(text)') is not null
    and to_regprocedure('private.is_distribution_admin()') is not null
    and to_regprocedure('private.home_content_text_ok(jsonb, integer, integer)') is not null
    and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'wba_posts' and column_name in ('blog_ref', 'remote_url', 'published_at', 'excerpt', 'html')) = 5
    and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'threads_posts' and column_name in ('threads_post_id', 'threads_permalink', 'content')) = 3
  )) as ok_to_apply,
  (select count(*) from public.threads_posts where status = 'published') as threads_published_rows
from x;
