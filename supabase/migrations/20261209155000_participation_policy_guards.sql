-- =====================================================================
-- F03 R4 실거래 켜기 전 고칠 점 2 (BE-F03-R4-POLICY-GUARDS)
-- 2026-12-09 · Claude-backend · 배정 msg_aff2721522c7(Claude-master), 근거 TEST-BE-F03-R3-POLICY-QA-20261209-CC-TEST-01.md
-- 결정: DEC-002-003-PAYMENT-POLICY-20261209 (4 목표 = 입금 확인 수량, 6 입금 기한 = 모집 마감)
-- 상태: 작성 + PGlite 시험만. 운영 적용은 별도 승인. 실거래 스위치(TRANSACTIONS_ENABLED 상수 false) 그대로.
--
-- 가. 입금 기한이 모집 마감보다 늦을 수 없다(마감과 같거나 이르게). 모집 시작보다 늦어야 한다.
--     새 check 제약 campaigns_payment_deadline_window. 신청의 예약 만료 = least(지금 + 72시간, 입금 기한)이라
--     이제 예약이 모집 마감을 넘지 않는다. 마감을 앞당겨 따로 둔 기한이 마감보다 늦어지면 저장이 막힌다(관리자가 기한도 고쳐야 함).
-- 나. 목표 기준은 'verified'(입금 확인 수량)만. 기존 제약 campaigns_goal_basis_check에서 'applied'를 뺀다(좁히기).
--     goal_basis 열과 옛 제약은 운영 DB에 이미 있다(20261116000000_initial_foundation, 운영 적용됨).
--
-- 운영 적용 전 확인(아래 DO 블록이 같은 것을 확인하고, 하나라도 다르면 아무것도 바꾸지 않고 멈춘다)
--   1. 옛 제약 정의가 정확히 (goal_basis IS NULL) OR goal_basis = ANY(ARRAY['verified','applied']) 이고 값 목록 전체가 {applied, verified}
--   2. goal_basis = 'applied' 행 0개
--   3. 입금 기한이 마감보다 늦거나 시작보다 이른 행 0개
--   점검 쿼리:
--     select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.campaigns'::regclass and conname = 'campaigns_goal_basis_check';
--     select count(*) from public.campaigns where goal_basis = 'applied';
--     select id, opens_at, closes_at, payment_deadline_at from public.campaigns
--       where payment_deadline_at > closes_at or payment_deadline_at <= opens_at;
--
-- 되돌리기: campaigns_payment_deadline_window 제약을 지우고, campaigns_goal_basis_check를 옛 정의(verified, applied)로 다시 만든다.
-- =====================================================================

do $$
declare
  v_def text;
  v_values text[];
  v_applied bigint;
  v_bad_deadline bigint;
  v_basis_checks integer;
begin
  select pg_get_constraintdef(c.oid) into v_def
  from pg_constraint c
  where c.conrelid = 'public.campaigns'::regclass and c.conname = 'campaigns_goal_basis_check' and c.contype = 'c';
  if v_def is null then
    raise exception 'R4 멈춤: campaigns_goal_basis_check 제약이 없습니다.' using errcode = 'no_data_found';
  end if;
  -- 옛 값 목록 전체 대조(따옴표 안 전체를 뽑아 정렬 비교)
  select array_agg(m[1] order by m[1]) into v_values from regexp_matches(v_def, '''([^'']+)''', 'g') as m;
  if v_values is distinct from array['applied', 'verified']
     or v_def <> 'CHECK (((goal_basis IS NULL) OR (goal_basis = ANY (ARRAY[''verified''::text, ''applied''::text]))))' then
    raise exception 'R4 멈춤: campaigns_goal_basis_check 정의가 예상과 다릅니다: %', v_def using errcode = 'check_violation';
  end if;
  -- goal_basis를 다루는 다른 check 제약이 없어야 한다
  select count(*) into v_basis_checks from pg_constraint c
  where c.conrelid = 'public.campaigns'::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) like '%goal_basis%';
  if v_basis_checks <> 1 then
    raise exception 'R4 멈춤: goal_basis check 제약이 %개입니다(1개여야 함).', v_basis_checks using errcode = 'check_violation';
  end if;

  select count(*) into v_applied from public.campaigns where goal_basis = 'applied';
  if v_applied > 0 then
    raise exception 'R4 멈춤: 목표 기준 applied 캠페인이 %개 있습니다. 먼저 정리해야 합니다.', v_applied using errcode = 'check_violation';
  end if;

  select count(*) into v_bad_deadline from public.campaigns
  where payment_deadline_at > closes_at or payment_deadline_at <= opens_at;
  if v_bad_deadline > 0 then
    raise exception 'R4 멈춤: 입금 기한이 모집 기간 밖인 캠페인이 %개 있습니다. 먼저 정리해야 합니다.', v_bad_deadline
      using errcode = 'check_violation';
  end if;
end;
$$;

-- 나. 목표 기준 좁히기
alter table public.campaigns drop constraint campaigns_goal_basis_check;
alter table public.campaigns add constraint campaigns_goal_basis_check
  check (goal_basis is null or goal_basis = 'verified');

-- 가. 입금 기한은 모집 기간 안(시작 < 기한 <= 마감)
alter table public.campaigns add constraint campaigns_payment_deadline_window check (
  payment_deadline_at is null
  or ((closes_at is null or payment_deadline_at <= closes_at) and (opens_at is null or payment_deadline_at > opens_at))
);
