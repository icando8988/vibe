-- ============================================================================
-- 내 정보: 이름과 휴대폰 번호(선택) — 본인만 읽고 쓴다
-- 2026-12-03 · CC-BACKEND-01 · Claude-master msg_28619f484fce 2번, 주인님 승인 범위 3(휴대폰 선택 수집)
--
-- 왜 profiles가 아니라 새 표인가
--   profiles는 승인 관리자가 모든 회원 행을 읽는다(profiles_admin_read). 이름·휴대폰을 거기 두면 관리자 화면 경로로 남의 번호가 읽힌다.
--   표시 이름(display_name) 수정은 관리자 본인만(20261203000000, 주인님 12-02 결정)이라 그 열도 쓰지 않는다.
--
-- 지키는 것
--   * 표 직접 접근은 모두 막는다(anon, authenticated, service_role). 본인 함수 두 개로만 읽고 쓴다(auth.uid() 기준, 인자에 사용자 id 없음).
--   * 관리자도 남의 행을 읽는 함수가 없다.
--   * 휴대폰은 숫자만(국내 휴대폰 01X, 10~11자리) 저장한다. 이름은 1~40자, 제어 문자 없음.
--   * 이름과 번호를 둘 다 비우고 저장하면 행을 지운다. 계정이 지워지면 함께 지워진다(on delete cascade).
--   * 감사 기록에는 남기지 않는다(본인 정보 수정이며 값이 개인정보라 기록하지 않음).
-- 되돌리기: drop function 두 개, drop table public.member_contacts.
-- ============================================================================

create table public.member_contacts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  full_name text check (full_name is null or (char_length(full_name) between 1 and 40 and full_name !~ '[[:cntrl:]]')),
  phone text check (phone is null or phone ~ '^01[016789][0-9]{7,8}$'),
  updated_at timestamptz not null default now(),
  constraint member_contacts_not_empty check (full_name is not null or phone is not null)
);

alter table public.member_contacts enable row level security;
revoke all on table public.member_contacts from public, anon, authenticated, service_role;

-- 1) 내 이름과 번호 읽기(없으면 0행)
create or replace function public.member_read_my_contact()
returns table (full_name text, phone text, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  return query select c.full_name, c.phone, c.updated_at from public.member_contacts c where c.user_id = v_uid;
end;
$$;

-- 2) 내 이름과 번호 저장(빈 값은 지움, 둘 다 비면 행 삭제). 반환: 저장 뒤 값(행이 없으면 0행)
create or replace function public.member_save_my_contact(p_full_name text, p_phone text)
returns table (full_name text, phone text, updated_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_name text := nullif(btrim(coalesce(p_full_name, '')), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if v_name is not null and (char_length(v_name) > 40 or v_name ~ '[[:cntrl:]]') then
    raise exception 'invalid name' using errcode = 'invalid_parameter_value';
  end if;
  if v_phone is not null and v_phone !~ '^01[016789][0-9]{7,8}$' then
    raise exception 'invalid phone' using errcode = 'invalid_parameter_value';
  end if;

  if v_name is null and v_phone is null then
    delete from public.member_contacts c where c.user_id = v_uid;
    return;
  end if;

  insert into public.member_contacts as c (user_id, full_name, phone)
  values (v_uid, v_name, v_phone)
  on conflict on constraint member_contacts_pkey do update
    set full_name = excluded.full_name, phone = excluded.phone, updated_at = now();

  return query select c.full_name, c.phone, c.updated_at from public.member_contacts c where c.user_id = v_uid;
end;
$$;

revoke all on function public.member_read_my_contact() from public, anon, service_role;
revoke all on function public.member_save_my_contact(text, text) from public, anon, service_role;
grant execute on function public.member_read_my_contact() to authenticated;
grant execute on function public.member_save_my_contact(text, text) to authenticated;
