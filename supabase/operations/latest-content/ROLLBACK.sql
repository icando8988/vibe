-- 최신콘텐츠 R4(쓰레드 게시 시각 190000 + 공개 후보 190100 + 자동 노출·노출 중지 20261212100000 + 홈 단추 글자 칸 20261212100100) — ROLLBACK(한 트랜잭션)
-- 생성: Claude-back gen-latest-ops-r4(2026-12-12). 직접 고치지 말고 migration을 고친 뒤 다시 만든다.
-- 앱을 먼저 되돌린 뒤 실행. 적용 상태(after)가 아니면 멈춘다.
-- 저장된 홈 내용에 ctaLabel이 있으면 멈춘다(옛 검사 함수가 그 키를 막으므로, 관리자 화면에서 되돌린 앱으로 다시 저장해도 안 됨 — 보고 후 결정).
-- 지워지는 것: 노출 중지 기록·감사(POSTCHECK hidden_rows_lost_on_rollback), 관리자 함수 2, 보조 함수 5, 공개 후보 함수, 관리자 판정 함수,
--   쓰레드 시각 트리거·함수·칸(POSTCHECK threads_times_lost_on_rollback). 홈 검사 함수는 20261211160000 본문으로 되돌린다.
-- 키트·허브 글과 홈 저장 내용은 건드리지 않는다.
begin;
lock table public.threads_posts in share row exclusive mode;
lock table private.home_content in share row exclusive mode;
do $guard$
declare r record;
begin
  select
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
     and pg_get_function_identity_arguments(p.oid) = 'p jsonb' and md5(replace(p.prosrc, chr(13), '')) = '815efd2fb27b976f57d3ea8199b5c1e5') as fp_home_new into r;
  if not (r.has_col = 1 and r.has_trg = 1 and r.has_stamp = 1 and r.has_admin = 1 and r.has_cand = 1 and r.has_hid = 1 and r.has_ev = 1 and r.has_evguard = 1 and r.has_urlkey = 1 and r.has_ishidden = 1 and r.has_assert = 1 and r.has_rows = 1 and r.has_list = 1 and r.has_set = 1 and r.fp_trg = 1 and r.fp_stamp = 1 and r.fp_admin = 1 and r.fp_cand = 1 and r.fp_hid = 1 and r.fp_ev = 1 and r.fp_evtrg1 = 1 and r.fp_evtrg2 = 1 and r.fp_evguard = 1 and r.fp_urlkey = 1 and r.fp_ishidden = 1 and r.fp_assert = 1 and r.fp_rows = 1 and r.fp_list = 1 and r.fp_set = 1 and r.fp_home_new = 1) then
    raise exception '최신콘텐츠 ROLLBACK 멈춤: 적용 상태가 아닙니다. PRECHECK 결과를 보고하세요.' using errcode = 'check_violation';
  end if;
  if (select content -> 'hero' from private.home_content) ? 'ctaLabel' then
    raise exception '최신콘텐츠 ROLLBACK 멈춤: 저장된 홈 내용에 ctaLabel이 있습니다. 보고하세요.' using errcode = 'check_violation';
  end if;
end
$guard$;
drop function public.latest_content_admin_set_hidden(text, text, text, boolean);
drop function public.latest_content_admin_list(text, text, integer);
drop function public.latest_content_candidates(text, integer);
drop function private.latest_content_rows(text, text, integer, integer, text, text);
drop function private.latest_content_is_hidden(text, text, text, text);
drop function private.latest_content_assert_admin();
drop table private.latest_content_visibility_events;
drop function private.latest_content_events_guard();
drop table private.latest_content_hidden;
drop function private.latest_content_url_key(text);
drop function private.latest_content_admin(uuid);
drop trigger threads_posts_published_at_stamp on public.threads_posts;
drop function public.threads_posts_published_at_stamp();
alter table public.threads_posts drop column published_at;
-- 홈 검사 함수 원래 본문(20261211160000 그대로)
create or replace function private.home_content_check(p jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  h jsonb;
  m jsonb;
  v_line jsonb;
  v_found boolean := false;
  v_accent text;
begin
  if coalesce(jsonb_typeof(p), '') <> 'object' then return 'INVALID_SHAPE'; end if;
  if (select array_agg(k order by k) from jsonb_object_keys(p) k) is distinct from array['hero', 'metrics'] then return 'INVALID_SHAPE'; end if;
  h := p -> 'hero';
  m := p -> 'metrics';
  if coalesce(jsonb_typeof(h), '') <> 'object' or coalesce(jsonb_typeof(m), '') <> 'object' then return 'INVALID_SHAPE'; end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(h) k)
     is distinct from array['departureDate', 'departureLabel', 'eyebrow', 'lead', 'note', 'titleAccent', 'titleLines'] then
    return 'INVALID_SHAPE';
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(m) k)
     is distinct from array['eyebrow', 'journeyDaysEstimate', 'journeyPlanKm', 'journeyPlanScopeLabel', 'journeySegments',
                            'title', 'trainingDailyMeters', 'trainingDays'] then
    return 'INVALID_SHAPE';
  end if;

  -- 모양(타입) 먼저, 길이·범위는 그다음
  if jsonb_typeof(h -> 'titleLines') <> 'array' or jsonb_array_length(h -> 'titleLines') not between 1 and 4 then return 'INVALID_SHAPE'; end if;
  for v_line in select x from jsonb_array_elements(h -> 'titleLines') x loop
    if jsonb_typeof(v_line) <> 'string' then return 'INVALID_SHAPE'; end if;
  end loop;
  if jsonb_typeof(h -> 'titleAccent') not in ('string', 'null') or jsonb_typeof(h -> 'note') not in ('string', 'null') then return 'INVALID_SHAPE'; end if;
  if jsonb_typeof(h -> 'eyebrow') <> 'string' or jsonb_typeof(h -> 'lead') <> 'string' or jsonb_typeof(h -> 'departureLabel') <> 'string'
     or jsonb_typeof(m -> 'eyebrow') <> 'string' or jsonb_typeof(m -> 'title') <> 'string' or jsonb_typeof(m -> 'journeyPlanScopeLabel') <> 'string' then
    return 'INVALID_SHAPE';
  end if;

  if not private.home_content_text_ok(h -> 'eyebrow', 1, 60) then return 'TOO_LONG'; end if;
  for v_line in select x from jsonb_array_elements(h -> 'titleLines') x loop
    if not private.home_content_text_ok(v_line, 1, 40) then return 'TOO_LONG'; end if;
  end loop;
  if jsonb_typeof(h -> 'titleAccent') = 'string' and not private.home_content_text_ok(h -> 'titleAccent', 1, 40) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(h -> 'lead', 1, 300) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(h -> 'departureLabel', 1, 40) then return 'TOO_LONG'; end if;
  if jsonb_typeof(h -> 'note') = 'string' and not private.home_content_text_ok(h -> 'note', 1, 200) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(m -> 'eyebrow', 1, 40) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(m -> 'title', 1, 80) then return 'TOO_LONG'; end if;
  if not private.home_content_text_ok(m -> 'journeyPlanScopeLabel', 1, 20) then return 'TOO_LONG'; end if;

  if not private.home_content_date_ok(h -> 'departureDate') then return 'INVALID_DATE'; end if;

  if not (private.home_content_int_ok(m -> 'trainingDailyMeters', 1, 400000)
      and private.home_content_int_ok(m -> 'trainingDays', 1, 10000)
      and private.home_content_int_ok(m -> 'journeyPlanKm', 1, 100000)
      and private.home_content_int_ok(m -> 'journeySegments', 1, 200)
      and private.home_content_int_ok(m -> 'journeyDaysEstimate', 1, 5000)) then
    return 'INVALID_NUMBER';
  end if;

  if jsonb_typeof(h -> 'titleAccent') = 'string' then
    v_accent := h ->> 'titleAccent';
    for v_line in select x from jsonb_array_elements(h -> 'titleLines') x loop
      if strpos(v_line #>> '{}', v_accent) > 0 then v_found := true; end if;
    end loop;
    if not v_found then return 'ACCENT_NOT_FOUND'; end if;
  end if;
  return null;
end $$;
commit;
