-- 최신콘텐츠 R4(쓰레드 게시 시각 190000 + 공개 후보 190100 + 자동 노출·노출 중지 20261212100000 + 홈 단추 글자 칸 20261212100100) — APPLY(한 트랜잭션)
-- 생성: Claude-back gen-latest-ops-r4(2026-12-12). 직접 고치지 말고 migration을 고친 뒤 다시 만든다.
-- 순서: PRECHECK가 before·ok_to_apply=true일 때만. 가운데는 네 migration 바이트 그대로(190000 → 190100 → 20261212100000 → 20261212100100).
begin;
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
  if not (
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
  ) then
    raise exception '최신콘텐츠 APPLY 멈춤: 앞 묶음(키트 표·허브 표·역할 표·홈 편집)이 없습니다.' using errcode = 'check_violation';
  end if;
  if r.has_col + r.has_trg + r.has_stamp + r.has_admin + r.has_cand + r.has_hid + r.has_ev + r.has_evguard + r.has_urlkey + r.has_ishidden + r.has_assert + r.has_rows + r.has_list + r.has_set <> 0 or r.fp_home_old <> 1 then
    raise exception '최신콘텐츠 APPLY 멈춤: 이미 일부 또는 전부 들어가 있거나 홈 검사 함수가 옛 본문이 아닙니다. PRECHECK 결과를 보고하세요.' using errcode = 'check_violation';
  end if;
end
$guard$;
-- 키트 쓰레드 실제 게시 시각(Claude-back, 2026-12-11, Codex-master msg_ca40fe7cb32e).
-- 최신콘텐츠는 확인 가능한 실제 발행 시각이 있는 글만 싣는다. threads_posts에는 게시 시각 칸이 없어 새로 둔다.
--   * 새로 게시되는 글부터: status가 published가 아닌 값에서 published로 바뀌는 순간 now()를 적는다.
--   * 칸은 트리거만 채운다: 넣을 때는 늘 비우고, 그 밖의 수정에서는 옛 값을 지킨다(본인 글 수정 권한으로 시각을 바꿀 수 없음).
--   * 기존 게시 글은 비어 있는 채로 둔다(임의 날짜를 넣지 않음 → 최신콘텐츠에서 빠짐).
-- 되돌리기: drop trigger threads_posts_published_at_stamp on public.threads_posts;
--          drop function public.threads_posts_published_at_stamp(); alter table public.threads_posts drop column published_at;

alter table public.threads_posts add column published_at timestamptz;

create or replace function public.threads_posts_published_at_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.published_at := null;
  elsif new.status = 'published' and old.status is distinct from 'published' then
    new.published_at := now();
  else
    new.published_at := old.published_at;
  end if;
  return new;
end;
$$;

revoke all on function public.threads_posts_published_at_stamp() from public, anon, authenticated, service_role;

create trigger threads_posts_published_at_stamp
  before insert or update on public.threads_posts
  for each row execute function public.threads_posts_published_at_stamp();
-- 최신콘텐츠 공개 후보 읽기(Claude-back, 2026-12-11, Codex-master msg_54d6d076ff6e·msg_ca40fe7cb32e).
-- 계약: handoff/workspace/.ai/results/BE-LATEST-CONTENT-CONTRACT-20261211-CC-BACKEND-01.md
-- 허브 표는 service_role도 직접 읽을 수 없어(publish_hub 309~311행) 공개 후보 칸만 돌려주는 함수를 둔다. 쓰기 없음.
-- 채널 하나씩 부른다(한 채널 실패가 다른 채널을 막지 않게). 실행은 service_role만.
-- 돌려주는 것: 발행 상태 + 공개 주소 + 실제 발행(확인) 시각이 있고, 글 주인이 승인된 관리자이며, 원문이 보관되지 않은 글.
--   threads     허브 threads 대상 + 키트 threads_posts(published_at은 20261211190000 뒤 새 게시부터)
--   instagram   허브 instagram 대상 + 키트 insta_posts·cns_insta_posts
--   naver_blog  허브 naver_blog 대상만(키트 blog_posts는 네이버 주소 칸이 없고 published_at 기본값이 만든 시각)
--   tistory     허브 tistory 대상만(인계·복사 기록과 확장 작업 행만으로는 넣지 않음 — 대상이 published여야 함)
--   wordpress   키트 wba_posts published만(원격 글이 publish일 때만 published, draft 제외).
--               허브 wordpress 대상은 설정이 draft여도 published로 기록하고 원격 상태를 저장하지 않아 넣지 않는다.
-- 공개 승인·주소 호스트·시각 범위·겹침은 앱(src/server/public-feed/latest-content-core.ts)이 다시 판정한다.
-- 되돌리기: drop function public.latest_content_candidates(text, integer); drop function private.latest_content_admin(uuid);

create or replace function private.latest_content_admin(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null
     and exists (select 1 from public.role_assignments r where r.user_id = p_user and r.role = 'admin')
     and exists (select 1 from public.profiles p where p.id = p_user and p.approval_status = 'approved');
$$;
revoke all on function private.latest_content_admin(uuid) from public, anon, authenticated, service_role;

create or replace function public.latest_content_candidates(p_channel text, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_rows jsonb;
begin
  if p_channel is null or p_channel not in ('threads', 'instagram', 'naver_blog', 'tistory', 'wordpress') then
    raise exception 'latest_content_candidates: 채널 이름이 올바르지 않습니다.' using errcode = '22023';
  end if;

  with hub as (
    select 'hub'::text as source, t.id::text as ref, t.external_url as url, t.published_at as at,
           i.title as title,
           left(coalesce(nullif(btrim(i.summary), ''), public.publish_hub_html_to_text(i.body_html)), 2000) as text,
           null::text as site
      from public.publish_hub_targets t
      join public.publish_hub_items i on i.id = t.item_id
     where t.platform = p_channel and p_channel <> 'wordpress'
       and t.status = 'published' and t.external_url is not null and t.published_at is not null
       and i.archived_at is null and private.latest_content_admin(i.created_by)
     order by t.published_at desc
     limit v_limit
  ), kit_threads as (
    select 'kit'::text, p.id::text, p.threads_permalink, p.published_at, null::text, left(p.content, 2000), null::text
      from public.threads_posts p
     where p_channel = 'threads' and p.status = 'published' and p.threads_post_id is not null
       and p.threads_permalink is not null and p.published_at is not null and private.latest_content_admin(p.user_id)
     order by p.published_at desc
     limit v_limit
  ), kit_insta as (
    select 'kit'::text, 'p:' || p.id::text, p.ig_permalink, p.published_at, null::text, left(p.caption, 2000), null::text
      from public.insta_posts p
     where p_channel = 'instagram' and p.status = 'published' and p.ig_permalink is not null
       and p.published_at is not null and private.latest_content_admin(p.user_id)
     order by p.published_at desc
     limit v_limit
  ), kit_cards as (
    select 'kit'::text, 'c:' || p.id::text, p.permalink, p.published_at, p.title, left(p.caption, 2000), null::text
      from public.cns_insta_posts p
     where p_channel = 'instagram' and p.status = 'published' and p.permalink is not null
       and p.published_at is not null and private.latest_content_admin(p.user_id)
     order by p.published_at desc
     limit v_limit
  ), kit_wp as (
    select 'kit'::text, p.id::text, p.remote_url, p.published_at, p.title,
           left(coalesce(nullif(btrim(p.excerpt), ''), public.publish_hub_html_to_text(p.html)), 2000), p.blog_ref
      from public.wba_posts p
     where p_channel = 'wordpress' and p.platform = 'wordpress' and p.status = 'published'
       and p.remote_url is not null and p.published_at is not null and private.latest_content_admin(p.user_id)
     order by p.published_at desc
     limit v_limit
  ), alls as (
    select * from hub
    union all select * from kit_threads
    union all select * from kit_insta
    union all select * from kit_cards
    union all select * from kit_wp
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'source', a.source, 'ref', a.ref, 'url', a.url, 'published_at', a.at,
           'title', a.title, 'text', a.text, 'site', a.site) order by a.at desc, a.ref), '[]'::jsonb)
    into v_rows
    from (select * from alls order by at desc, ref limit v_limit) a;
  return v_rows;
end;
$$;

revoke all on function public.latest_content_candidates(text, integer) from public, anon, authenticated;
grant execute on function public.latest_content_candidates(text, integer) to service_role;
-- 최신콘텐츠 자동 노출 + 노출 중지(Claude-back, 2026-12-12, R4).
-- 근거: 주인님 결정(12-11) "포스팅 완료되면 자동 노출이 기본" + "노출을 원하지 않은 경우 노출 중지 버튼",
--       Codex-master msg_f83eecac865e·msg_058ed3ae5818·msg_5c61d796a66c·msg_0cce2538e2fa.
-- 계약: handoff/workspace/.ai/results/BE-LATEST-CONTENT-R4-CONTRACT-20261212-CC-BACKEND-01.md
--
-- 이 파일이 하는 일(20261211190100 다음에 적용)
--  1) private.latest_content_hidden: 노출 중지한 글(채널·출처·원본 id, 중지 때 주소). 행이 있으면 공개에서 뺀다.
--     같은 채널에서 주소 열쇠(private.latest_content_url_key, 앱 normalizedUrl과 같은 규칙)가 같은 다른 행(허브·키트 겹침)도 함께 뺀다.
--  2) private.latest_content_visibility_events: 중지·다시 노출 감사(추가만).
--  3) private.latest_content_rows: 공개 자격 판정 한 곳(20261211190100 조건 그대로) + 중지 여부.
--     중지 거르기는 정렬·상한(limit) 앞에서 한다 → 중지 글이 아무리 많아도 공개 상한을 차지하지 않는다.
--  4) public.latest_content_candidates: 같은 이름·같은 모양으로 바꿔 씀(중지 글 제외). 실행은 service_role만 그대로.
--  5) public.latest_content_admin_list / latest_content_admin_set_hidden: 승인된 관리자만(authenticated + private.is_distribution_admin).
-- 쓰레드 게시 시각 칸·트리거(20261211190000)와 private.latest_content_admin은 그대로 쓴다.
-- 되돌리기(ROLLBACK.sql이 같은 순서로 한다, 중지 기록·감사는 사라짐):
-- drop function public.latest_content_admin_set_hidden(text, text, text, boolean);
-- drop function public.latest_content_admin_list(text, text, integer);
-- drop function private.latest_content_rows(text, text, integer, integer, text, text);
-- drop function private.latest_content_is_hidden(text, text, text, text);
-- drop function private.latest_content_assert_admin();
-- drop table private.latest_content_visibility_events;
-- drop function private.latest_content_events_guard();
-- drop table private.latest_content_hidden;
-- drop function private.latest_content_url_key(text);
-- (그다음 20261211190100의 latest_content_candidates 본문을 다시 적용)

-- ---------------------------------------------------------------------
-- 1. 표
-- ---------------------------------------------------------------------
-- 겹침 판단용 주소 열쇠: 앱 normalizedUrl(latest-content-core.ts)과 같은 규칙.
-- 호스트 소문자·기본 포트 443 뺌, 조각(#) 뺌, 경로 비면 '/', 경로 끝 빗금 하나 뺌, 빈 '?' 뺌.
-- 앱은 이 열쇠가 같은 행을 공개 id 하나로 합치므로, 중지·다시 노출도 같은 열쇠로 묶어야 다른 표기 행이 되살아나지 않는다
-- (Codex-test TEST-BE-LATEST-CONTENT-R4-3D8E999F: 끝 빗금·조각만 다른 허브·키트 행).
create or replace function private.latest_content_url_key(p_url text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when s.m is null then p_url
    else 'https://' || regexp_replace(lower(s.m[1]), ':443$', '')
      || case when s.m[2] = '' then '/' when char_length(s.m[2]) > 1 then regexp_replace(s.m[2], '/$', '') else s.m[2] end
      || case when coalesce(s.m[3], '?') = '?' then '' else s.m[3] end
  end
  from (select regexp_match(p_url, '^[Hh][Tt][Tt][Pp][Ss]://([^/?#]*)([^?#]*)(\?[^#]*)?') as m) s;
$$;

create table private.latest_content_hidden (
  channel    text not null check (channel in ('threads', 'instagram', 'naver_blog', 'tistory', 'wordpress')),
  source     text not null check (source in ('hub', 'kit')),
  ref        text not null check (char_length(ref) between 1 and 80),
  url        text not null check (char_length(url) between 1 and 2048),
  url_key    text generated always as (private.latest_content_url_key(url)) stored,
  hidden_by  uuid not null,
  hidden_at  timestamptz not null default now(),
  primary key (channel, source, ref)
);
create index latest_content_hidden_url on private.latest_content_hidden (channel, url_key);

create table private.latest_content_visibility_events (
  id          bigint generated always as identity primary key,
  action      text not null check (action in ('hide', 'show')),
  channel     text not null,
  source      text not null,
  ref         text not null,
  url         text,
  actor_id    uuid not null,
  created_at  timestamptz not null default now()
);

alter table private.latest_content_hidden enable row level security;
alter table private.latest_content_visibility_events enable row level security;
revoke all on table private.latest_content_hidden from public, anon, authenticated, service_role;
revoke all on table private.latest_content_visibility_events from public, anon, authenticated, service_role;
revoke all on sequence private.latest_content_visibility_events_id_seq from public, anon, authenticated, service_role;

-- 감사는 추가만.
create or replace function private.latest_content_events_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'LATEST_CONTENT_EVENTS_APPEND_ONLY: %', tg_op using errcode = 'insufficient_privilege';
end $$;
create trigger latest_content_events_append_only before update or delete on private.latest_content_visibility_events
  for each row execute function private.latest_content_events_guard();
create trigger latest_content_events_no_truncate before truncate on private.latest_content_visibility_events
  for each statement execute function private.latest_content_events_guard();

-- ---------------------------------------------------------------------
-- 2. 내부 helper(실행 권한 없음)
-- ---------------------------------------------------------------------
create or replace function private.latest_content_is_hidden(p_channel text, p_source text, p_ref text, p_url text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- 두 조건을 나눠 각각 기본 키·(channel, url_key) 색인을 타게 하고, 열쇠는 한 번만 계산한다(스칼라 부분 질의).
  select exists (
           select 1 from private.latest_content_hidden h
            where h.channel = p_channel and h.source = p_source and h.ref = p_ref)
      or exists (
           select 1 from private.latest_content_hidden h
            where h.channel = p_channel and h.url_key = (select private.latest_content_url_key(p_url)));
$$;

create or replace function private.latest_content_assert_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_uid uuid := (select auth.uid());
begin
  if not coalesce(v_uid is not null and private.is_distribution_admin(), false) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return v_uid;
end $$;

-- 공개 자격(20261211190100과 같은 조건) + 중지 여부. p_mode: public(중지 제외) | all | hidden(중지만).
-- 거르기 → 정렬 → offset·limit 순서. p_limit null = 전부. p_ref가 있으면 그 한 글만(p_source와 함께).
-- 글 본문 변환(publish_hub_html_to_text)은 상한 뒤 남은 행에만 한다.
create or replace function private.latest_content_rows(
  p_channel text, p_mode text, p_limit integer, p_offset integer, p_source text, p_ref text)
returns table (source text, ref text, url text, at timestamptz, title text, body text, site text, hidden boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- plpgsql: 본문 속 키트·허브 표를 만들 때가 아니라 부를 때 확인한다(20261211190100과 같음, 적용 순서 독립).
  return query
  with hub as (
    select 'hub'::text as source, t.id::text as ref, t.external_url as url, t.published_at as at,
           i.title as title, i.summary as summary, i.body_html as html, null::text as site
      from public.publish_hub_targets t
      join public.publish_hub_items i on i.id = t.item_id
     where t.platform = p_channel and p_channel <> 'wordpress'
       and t.status = 'published' and t.external_url is not null and t.published_at is not null
       and i.archived_at is null and private.latest_content_admin(i.created_by)
       and (p_ref is null or (p_source = 'hub' and t.id::text = p_ref))
  ), kit_threads as (
    select 'kit'::text, p.id::text, p.threads_permalink, p.published_at, null::text, p.content, null::text, null::text
      from public.threads_posts p
     where p_channel = 'threads' and p.status = 'published' and p.threads_post_id is not null
       and p.threads_permalink is not null and p.published_at is not null and private.latest_content_admin(p.user_id)
       and (p_ref is null or (p_source = 'kit' and p.id::text = p_ref))
  ), kit_insta as (
    select 'kit'::text, 'p:' || p.id::text, p.ig_permalink, p.published_at, null::text, p.caption, null::text, null::text
      from public.insta_posts p
     where p_channel = 'instagram' and p.status = 'published' and p.ig_permalink is not null
       and p.published_at is not null and private.latest_content_admin(p.user_id)
       and (p_ref is null or (p_source = 'kit' and 'p:' || p.id::text = p_ref))
  ), kit_cards as (
    select 'kit'::text, 'c:' || p.id::text, p.permalink, p.published_at, p.title, p.caption, null::text, null::text
      from public.cns_insta_posts p
     where p_channel = 'instagram' and p.status = 'published' and p.permalink is not null
       and p.published_at is not null and private.latest_content_admin(p.user_id)
       and (p_ref is null or (p_source = 'kit' and 'c:' || p.id::text = p_ref))
  ), kit_wp as (
    select 'kit'::text, p.id::text, p.remote_url, p.published_at, p.title, p.excerpt, p.html, p.blog_ref
      from public.wba_posts p
     where p_channel = 'wordpress' and p.platform = 'wordpress' and p.status = 'published'
       and p.remote_url is not null and p.published_at is not null and private.latest_content_admin(p.user_id)
       and (p_ref is null or (p_source = 'kit' and p.id::text = p_ref))
  ), alls as (
    select * from hub
    union all select * from kit_threads
    union all select * from kit_insta
    union all select * from kit_cards
    union all select * from kit_wp
  ), flagged as (
    select a.*, private.latest_content_is_hidden(p_channel, a.source, a.ref, a.url) as hidden from alls a
  ), picked as (
    select f.* from flagged f
     where p_mode = 'all' or f.hidden = (p_mode = 'hidden')
     order by f.at desc, f.source, f.ref
     limit p_limit offset greatest(coalesce(p_offset, 0), 0)
  )
  select k.source, k.ref, k.url, k.at, k.title,
         left(coalesce(nullif(btrim(k.summary), ''),
                       case when k.html is null then null else public.publish_hub_html_to_text(k.html) end), 2000),
         k.site, k.hidden
    from picked k
   order by k.at desc, k.source, k.ref;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. 공개 후보(같은 이름·같은 돌려주는 모양, 중지 글 제외)
-- ---------------------------------------------------------------------
create or replace function public.latest_content_candidates(p_channel text, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
begin
  if p_channel is null or p_channel not in ('threads', 'instagram', 'naver_blog', 'tistory', 'wordpress') then
    raise exception 'latest_content_candidates: 채널 이름이 올바르지 않습니다.' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'source', r.source, 'ref', r.ref, 'url', r.url, 'published_at', r.at,
             'title', r.title, 'text', r.body, 'site', r.site) order by r.at desc, r.source, r.ref)
      from private.latest_content_rows(p_channel, 'public', v_limit, 0, null, null) r), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. 관리자 함수
-- ---------------------------------------------------------------------
-- 목록. p_mode: overview(최신 30 ∪ 공개 중 최신 30 ∪ 중지 앞 500) | counts(수만) | hidden_page(중지 글 p_hidden_offset부터 500).
-- 돌려주는 것: {shown, hidden, items:[{source, ref, url, published_at, title, text, site, hidden}]}. 수는 채널 전체.
create or replace function public.latest_content_admin_list(p_channel text, p_mode text, p_hidden_offset integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.latest_content_assert_admin();
  v_shown bigint;
  v_hidden bigint;
  v_items jsonb;
begin
  if p_channel is null or p_channel not in ('threads', 'instagram', 'naver_blog', 'tistory', 'wordpress')
     or p_mode is null or p_mode not in ('overview', 'counts', 'hidden_page')
     or (p_mode = 'hidden_page' and (p_hidden_offset is null or p_hidden_offset < 0)) then
    raise exception 'INVALID' using errcode = '22023';
  end if;
  select count(*) filter (where not r.hidden), count(*) filter (where r.hidden)
    into v_shown, v_hidden
    from private.latest_content_rows(p_channel, 'all', null, 0, null, null) r;

  select coalesce(jsonb_agg(jsonb_build_object(
           'source', x.source, 'ref', x.ref, 'url', x.url, 'published_at', x.at,
           'title', x.title, 'text', x.body, 'site', x.site, 'hidden', x.hidden) order by x.at desc, x.source, x.ref), '[]'::jsonb)
    into v_items
    from (
      select * from private.latest_content_rows(p_channel, 'all', 30, 0, null, null) where p_mode = 'overview'
      union
      -- 최신 글이 모두 중지돼도 지금 공개 중인 글(공개 상한 12 이상)을 늘 볼 수 있게
      select * from private.latest_content_rows(p_channel, 'public', 30, 0, null, null) where p_mode = 'overview'
      union
      select * from private.latest_content_rows(p_channel, 'hidden', 500, 0, null, null) where p_mode = 'overview'
      union
      select * from private.latest_content_rows(p_channel, 'hidden', 500, p_hidden_offset, null, null) where p_mode = 'hidden_page'
    ) x;
  return jsonb_build_object('shown', v_shown, 'hidden', v_hidden, 'items', v_items);
end;
$$;

-- 노출 중지(p_hidden true)·다시 노출(false). 돌려주는 것: {changed, hidden}.
-- 중지는 지금 공개 자격이 있는 글만(없으면 NOT_FOUND). 다시 노출은 그 글의 중지 행과, 같은 채널에서 지금 주소가 같은 중지 행을 지운다.
create or replace function public.latest_content_admin_set_hidden(p_channel text, p_source text, p_ref text, p_hidden boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := private.latest_content_assert_admin();
  v_url text;
  v_n integer;
begin
  if p_channel is null or p_channel not in ('threads', 'instagram', 'naver_blog', 'tistory', 'wordpress')
     or p_source is null or p_source not in ('hub', 'kit')
     or p_ref is null or char_length(p_ref) not between 1 and 80 or p_hidden is null then
    raise exception 'INVALID' using errcode = '22023';
  end if;
  select r.url into v_url from private.latest_content_rows(p_channel, 'all', 1, 0, p_source, p_ref) r;

  if p_hidden then
    if v_url is null then
      raise exception 'NOT_FOUND' using errcode = 'P0002';
    end if;
    insert into private.latest_content_hidden (channel, source, ref, url, hidden_by)
    values (p_channel, p_source, p_ref, v_url, v_actor)
    on conflict (channel, source, ref) do nothing;
    get diagnostics v_n = row_count;
  else
    delete from private.latest_content_hidden h
     where h.channel = p_channel
       and ((h.source = p_source and h.ref = p_ref)
            or (v_url is not null and h.url_key = (select private.latest_content_url_key(v_url))));
    get diagnostics v_n = row_count;
  end if;

  if v_n > 0 then
    insert into private.latest_content_visibility_events (action, channel, source, ref, url, actor_id)
    values (case when p_hidden then 'hide' else 'show' end, p_channel, p_source, p_ref, v_url, v_actor);
  end if;
  return jsonb_build_object('changed', v_n > 0, 'hidden', p_hidden);
end;
$$;

-- ---------------------------------------------------------------------
-- 5. 권한
-- ---------------------------------------------------------------------
revoke all on function private.latest_content_events_guard() from public, anon, authenticated, service_role;
revoke all on function private.latest_content_url_key(text) from public, anon, authenticated, service_role;
revoke all on function private.latest_content_is_hidden(text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function private.latest_content_assert_admin() from public, anon, authenticated, service_role;
revoke all on function private.latest_content_rows(text, text, integer, integer, text, text) from public, anon, authenticated, service_role;
revoke all on function public.latest_content_candidates(text, integer) from public, anon, authenticated;
grant execute on function public.latest_content_candidates(text, integer) to service_role;
revoke all on function public.latest_content_admin_list(text, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.latest_content_admin_set_hidden(text, text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.latest_content_admin_list(text, text, integer) to authenticated;
grant execute on function public.latest_content_admin_set_hidden(text, text, text, boolean) to authenticated;
-- 홈 편집: 최신콘텐츠 단추 글자 칸(hero.ctaLabel) 더하기(Claude-back, 2026-12-12, 최신콘텐츠 R4).
-- 계약: handoff/workspace/.ai/results/BE-LATEST-CONTENT-R4-CONTRACT-20261212-CC-BACKEND-01.md 4절.
-- 하는 일: private.home_content_check만 바꿔 씀(같은 이름·같은 인자). 다른 함수·표·저장된 행은 고치지 않는다.
--  - hero 키는 옛 7개 또는 7개 + ctaLabel(이전 저장 자료가 그대로 통과).
--  - ctaLabel은 문자열, 홈 글 규칙(앞뒤 공백·금지 글자 없음), 1~30자. 비울 수 없다(null 불가).
--  - 저장된 행에 ctaLabel이 없으면 앱이 읽을 때 기본값 "최신콘텐츠 보기"를 쓴다(src/lib/content/home-content.ts).
--  - 안내 문구가 옛 기본값과 글자 하나까지 같으면 앱이 읽을 때 새 기본값으로 바꿔 보여 준다(저장은 관리자 저장 때).
-- 표 check 제약(private.home_content_check(content) is null)은 이 함수를 부르므로 따로 고칠 것 없다.
-- 되돌리기: 20261211160000의 private.home_content_check 본문을 다시 적용(그 전에 저장된 ctaLabel이 있으면 먼저 그 키를 빼야 함, ROLLBACK.sql 참고).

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
  -- R4: 옛 7개 또는 ctaLabel을 더한 8개. 빈 객체(array_agg null)도 막히게 coalesce.
  if coalesce((select array_agg(k order by k collate "C") from jsonb_object_keys(h) k), '{}'::text[])
     not in (array['departureDate', 'departureLabel', 'eyebrow', 'lead', 'note', 'titleAccent', 'titleLines'],
             array['ctaLabel', 'departureDate', 'departureLabel', 'eyebrow', 'lead', 'note', 'titleAccent', 'titleLines']) then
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
  if h ? 'ctaLabel' and jsonb_typeof(h -> 'ctaLabel') <> 'string' then return 'INVALID_SHAPE'; end if;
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
  if h ? 'ctaLabel' and not private.home_content_text_ok(h -> 'ctaLabel', 1, 30) then return 'TOO_LONG'; end if;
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
