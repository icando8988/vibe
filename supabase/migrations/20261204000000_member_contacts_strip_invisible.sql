-- ============================================================================
-- 내 정보 이름: 보이지 않는 글자 걷어 내기(20261203040000 저장 함수 교체, forward only)
-- 2026-12-04 · CC-BACKEND-01 · Claude-master 배정 msg_5c5f673ec0f6(Tester 참고 4: 너비 0 빈칸만 넣어도 저장됨)
--
-- 규칙(서버 src/server/member-profile/core.ts parseFullName과 같은 글자 목록):
--   1. 보이지 않는 글자를 어디에 있든 모두 지운다:
--      U+00AD, U+115F, U+1160, U+180E, U+200B, U+200C, U+200E, U+200F, U+202A~U+202E, U+2060~U+2064, U+2066~U+2069, U+3164, U+FEFF, U+FFA0
--   2. 앞뒤에서만 걷는다: 탭·줄바꿈·세로탭·폼피드·CR·스페이스, U+00A0, U+1680, U+2000~U+200A, U+200D(ZWJ, 글자 사이는 남김), U+2028, U+2029, U+202F, U+205F, U+3000
--   3. 비면 null(이름 지우기). 이름과 번호가 모두 null이면 행 삭제(전과 같음)
-- 읽기 함수, 표, 권한은 그대로. 되돌리기: 20261203040000의 member_save_my_contact 본문으로 다시 create or replace.
-- ============================================================================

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
  v_name text := nullif(
    regexp_replace(
      regexp_replace(coalesce(p_full_name, ''), '[\u00AD\u115F\u1160\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFEFF\uFFA0]', '', 'g'),
      '^[\t\n\u000B\f\r \u00A0\u1680\u2000-\u200A\u200D\u2028\u2029\u202F\u205F\u3000]+|[\t\n\u000B\f\r \u00A0\u1680\u2000-\u200A\u200D\u2028\u2029\u202F\u205F\u3000]+$', '', 'g'),
    '');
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

revoke all on function public.member_save_my_contact(text, text) from public, anon, service_role;
grant execute on function public.member_save_my_contact(text, text) to authenticated;
