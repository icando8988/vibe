-- BE-ZERO-PAYMENT-FIX 운영 적용(주인님 운영 DB 적용 승인 뒤에만). 2026-12-09 Claude-backend
-- 순서: PRECHECK.sql(ok_to_apply = true) → 이 파일 → PRECHECK.sql(applied_ok = true).
-- 한 트랜잭션. 아래 migration을 바이트 그대로 붙였다(자체 멈춤: 여섯 함수의 운영 본문 지문). 손으로 고치지 않는다.
-- 포함: 20261209190000_participation_zero_payment_fix.sql  sha256 82b8617607e76711697330f9a92a9397816233380129b1dfa18237d0c2f36c02

begin;

-- >>>>> 20261209190000_participation_zero_payment_fix.sql 시작
-- BE-ZERO-PAYMENT-FIX: 0원 입금 기록 뒤 취소·미달 환불·기한 지남이 막히던 것 고치기. 2026-12-09 Claude-backend
-- 판단: BE-ADMIN-PARTICIPATION-API 보고서 끝 절, Claude-master 승인 msg_ff3604866d7d(1·2 둘 다).
--
-- 1. participation_admin_cancel_core: 받은 돈 0원인 금액 다름(mismatch) = 돈 없는 주문 → 입금 전처럼 환불 없이 취소·수량 되돌림.
--    닫힌 주문(취소·기한 지남) + 받은 돈 0원은 CONFLICT 대신 "이미 닫힌 주문"(replay). 관리자 취소·취소 요청 승인·미달 전액 환불이 같은 길.
-- 2. participation_admin_verify_payment: 받은 금액 1원 이상(0원 기록 막기). 들어온 돈이 없으면 입금 내역 없음(reject_report).
-- 3·4. participation_expire_campaign·participation_expire_due: 입금 전 + 받은 돈 0원인 금액 다름도 기한이 지나면 닫는다.
-- 5. participation_admin_close_shortfall: 결과 숫자 refunds_requested는 실제 환불을 접수한 주문만 센다(0원 주문 제외).
-- 6. participation_admin_list_campaigns(관리자 목록 20261209180000, 검수 통과 뒤 낮은 것 2가지 msg_4d917595bdb6):
--    처리할 일·문제는 칩과 같은 주문 수(겹친 주문 한 번), 미달 후보는 목표 기준 verified일 때만(close_shortfall과 같게).
--
-- 여섯 함수 모두 원래 본문(20261209130000·150000·180000)에서 표시한 곳만 바꿨다(ZERO-FIX 주석). 1~5는 운영 적용된 함수, 6은 관리자 목록 migration 함수. 표·제약·권한은 안 바꿈.
-- 원래 본문 지문(LF·CRLF)이 다르면 멈춘다. 그래서 관리자 목록(20261209180000)이 먼저 적용돼 있어야 한다. 실거래 스위치는 그대로 꺼짐.

do $guard$
declare
  r record;
  v_md5 text;
begin
  for r in select * from (values
    ('participation_admin_cancel_core', '8ec8704125ccd75968e7809277da86ba', '029df279828c0bd8dade20da18f43189'),
    ('participation_admin_verify_payment', '770d744e2339dca93b70387371c96210', '884c0be949f779c55821c9969ea3a791'),
    ('participation_expire_campaign', 'd2e12f539c48b2435e79d6e8c34de65a', 'd84c1f1fa9568294d278a6382e9f6068'),
    ('participation_expire_due', '666765a99c3c9385489ea58a1cb173cc', 'dd359695a814982abcd51df4861cf1d4'),
    ('participation_admin_close_shortfall', '87e54178e300d1a2849a3121b82a5e75', 'a8c5146563959ce66c384503ad593a58'),
    ('participation_admin_list_campaigns', 'af9a5be65b481276dc948ecc636e0a6e', '14c5d1b93b7533b4333a0d1d4f5d1a96')
  ) as t(fname, lf, crlf) loop
    select md5(p.prosrc) into v_md5 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = r.fname;
    if v_md5 is null or v_md5 not in (r.lf, r.crlf) then
      raise exception 'ZERO-FIX 멈춤: % 본문이 원래 판과 다릅니다(%). 이미 적용됐거나, 관리자 목록이 아직 없거나, 다른 변경이 있습니다.', r.fname, coalesce(v_md5, '없음')
        using errcode = 'check_violation';
    end if;
  end loop;
end;
$guard$;

create or replace function public.participation_admin_cancel_core(
  p_actor_id uuid,
  p_order public.orders,
  p_reason text,
  p_action text
)
returns jsonb
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_order public.orders%rowtype := p_order;
  v_received bigint;
begin
  if v_order.fulfillment_status in ('shipped', 'delivered', 'released') or v_order.order_status = 'completed' then
    return public.participation_result('CONFLICT', '이미 보냈거나 전달한 주문은 취소할 수 없습니다.', v_order);
  end if;
  if v_order.payment_status = 'reported' then
    return public.participation_result('CONFLICT', '입금 확인 요청이 있습니다. 먼저 입금을 확인하거나 내역 없음으로 처리해 주세요.', v_order);
  end if;

  if v_order.order_status in ('cancelled', 'expired') then
    if v_order.payment_status = 'mismatch' and v_order.refund_status = 'none' then
      v_received := public.participation_received_krw(v_order.id);
      if v_received <= 0 then
        -- ZERO-FIX: 받은 돈이 0원인 닫힌 주문은 돌려줄 것이 없다(멈추지 않고 그대로)
        return public.participation_result(null, '이미 닫힌 주문입니다. 받은 돈이 없어 환불할 것이 없습니다.', v_order, true);
      end if;
      insert into public.refunds (order_id, amount_krw, status, internal_note) values (v_order.id, v_received, 'requested', p_reason);
      update public.orders o set refund_status = 'requested' where o.id = v_order.id returning * into v_order;
      insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
      values (p_actor_id, case when p_actor_id is null then 'system' else 'admin' end, p_action || '.refund_late', 'order',
              v_order.id::text, p_reason, jsonb_build_object('amount_krw', v_received));
      return public.participation_result(null, '늦게 온 입금의 환불을 접수했습니다.', v_order);
    end if;
    return public.participation_result(null, '이미 닫힌 주문입니다.', v_order, true);
  end if;

  -- ZERO-FIX: 입금 전, 또는 금액 다름인데 받은 돈이 0원(돈 없는 주문) → 환불 없이 취소
  if v_order.payment_status = 'unpaid'
     or (v_order.payment_status = 'mismatch' and public.participation_received_krw(v_order.id) <= 0) then
    update public.orders o
    set order_status = 'cancelled', inventory_released_at = now()
    where o.id = v_order.id
    returning * into v_order;
    v_received := 0;
  else
    -- verified 또는 mismatch: 받은 돈 전액 환불 접수
    v_received := public.participation_received_krw(v_order.id);
    if v_received <= 0 then
      return public.participation_result('CONFLICT', '환불할 받은 돈 기록이 없습니다.', v_order);
    end if;
    if v_order.refund_status = 'none' then
      insert into public.refunds (order_id, amount_krw, status, internal_note) values (v_order.id, v_received, 'requested', p_reason);
    end if;
    update public.orders o
    set order_status = 'cancelled', inventory_released_at = now(),
        refund_status = case when o.refund_status = 'none' then 'requested' else o.refund_status end
    where o.id = v_order.id
    returning * into v_order;
  end if;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, case when p_actor_id is null then 'system' else 'admin' end, p_action, 'order', v_order.id::text, p_reason,
          jsonb_build_object('payment_status', v_order.payment_status, 'refund_krw', v_received));
  return public.participation_result(null,
    case when v_received > 0 then '취소하고 전액 환불을 접수했습니다.' else '취소했습니다.' end, v_order);
end;
$$;

create or replace function public.participation_admin_verify_payment(
  p_actor_id uuid,
  p_order_id uuid,
  p_expected_version integer,
  p_received_krw bigint,
  p_reconciliation_ref text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_ref text := nullif(btrim(p_reconciliation_ref), '');
  v_status text;
  v_total_received bigint;
  v_campaign public.campaigns%rowtype;
  v_verified_qty bigint;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_order_id is null or p_expected_version is null or p_received_krw is null or p_received_krw < 1
     or p_received_krw > 100000000 then
    -- ZERO-FIX: 0원 기록 막기. 들어온 돈이 없으면 participation_admin_reject_report(입금 내역 없음)
    return public.participation_result('INVALID_AMOUNT', '받은 금액은 1원 이상 1억 원 이하의 정수여야 합니다. 들어온 돈이 없으면 입금 내역 없음으로 처리해 주세요.');
  end if;
  if v_ref is not null and char_length(v_ref) > 100 then
    return public.participation_result('INVALID_INPUT', '대사 참조는 100자까지 쓸 수 있습니다.');
  end if;

  v_order := public.participation_lock_order(p_order_id);
  if v_order.id is null then
    return public.participation_result('FORBIDDEN', '주문을 찾을 수 없습니다.');
  end if;
  -- version은 정리 전에 대조한다(관리자가 본 화면 기준). 정리 때문에 version이 올라도 결과가 갈리지 않게.
  if v_order.version <> p_expected_version then
    return public.participation_result('CONFLICT', '주문 상태가 바뀌었습니다. 새로 고친 뒤 다시 시도해 주세요.', v_order);
  end if;
  -- R2 나: 신청·확인 요청과 같이 캠페인 잠금 아래 만료분을 먼저 정리한다. 만료 시각이 지난 주문의 돈은 늦은 돈(mismatch).
  perform public.participation_expire_campaign(v_order.campaign_id);
  select * into v_order from public.orders o where o.id = p_order_id;
  if v_order.payment_status = 'verified' then
    return public.participation_result('INVALID_TRANSITION', '이미 입금 확인된 주문입니다.', v_order);
  end if;
  if v_order.refund_status <> 'none' then
    return public.participation_result('INVALID_TRANSITION', '환불 절차가 시작된 주문입니다. 입금은 환불을 시작하기 전에 모두 기록해 주세요.', v_order);
  end if;

  -- R2 가: 이번 입금 한 건을 기록하고, 받은 돈 = 지금까지 기록한 입금 합계.
  v_total_received := public.participation_received_krw(p_order_id) + p_received_krw;
  if v_order.order_status in ('active', 'cancellation_requested') and v_total_received = v_order.total_krw then
    v_status := 'verified';
  else
    -- 합계가 주문 금액과 다르거나, 닫힌 주문(취소·만료)에 늦게 온 돈(M05)
    v_status := 'mismatch';
  end if;

  -- R2 사: 회원 확인 요청 때 만든 기록이 열려 있으면 그 기록을 이번 입금 기록으로 닫는다(reported가 남지 않게).
  update public.payment_records pr
  set received_krw = p_received_krw, status = v_status, reconciliation_ref = v_ref, verified_by = p_actor_id, verified_at = now()
  where pr.id = (select x.id from public.payment_records x where x.order_id = p_order_id and x.status = 'reported'
                 order by x.created_at desc, x.id desc limit 1);
  if not found then
    insert into public.payment_records (order_id, expected_krw, received_krw, status, reconciliation_ref, verified_by, verified_at)
    values (p_order_id, v_order.total_krw, p_received_krw, v_status, v_ref, p_actor_id, now());
  end if;
  update public.orders o set payment_status = v_status where o.id = p_order_id returning * into v_order;

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'payment.' || v_status, 'order', p_order_id::text,
          jsonb_build_object('expected_krw', v_order.total_krw, 'received_krw', p_received_krw,
                             'received_total_krw', v_total_received, 'order_status', v_order.order_status));

  -- 목표 첫 달성(입금 확인 수량 기준) 한 번 기록
  if v_status = 'verified' then
    select * into v_campaign from public.campaigns c where c.id = v_order.campaign_id;
    if v_campaign.goal_first_reached_at is null and v_campaign.goal_basis = 'verified' and v_campaign.min_goal_qty is not null then
      select coalesce(sum(o.quantity), 0) into v_verified_qty from public.orders o
      where o.campaign_id = v_order.campaign_id and o.payment_status = 'verified'
        and o.order_status in ('active', 'cancellation_requested', 'completed');
      if v_verified_qty >= v_campaign.min_goal_qty then
        update public.campaigns c set goal_first_reached_at = now() where c.id = v_order.campaign_id;
        insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
        values (p_actor_id, 'admin', 'campaign.goal_reached', 'campaign', v_order.campaign_id::text,
                jsonb_build_object('verified_qty', v_verified_qty, 'min_goal_qty', v_campaign.min_goal_qty));
      end if;
    end if;
  end if;

  return public.participation_result(null,
    case when v_status = 'verified' then '입금을 확인했습니다.' else '금액이 달라 대사가 필요한 입금으로 기록했습니다.' end,
    v_order, false, jsonb_build_object('payment_record_status', v_status, 'received_total_krw', v_total_received));
end;
$$;

create or replace function public.participation_expire_campaign(p_campaign_id uuid)
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_n integer;
begin
  with due as (
    update public.orders o
    set order_status = 'expired', inventory_released_at = now()
    where o.campaign_id = p_campaign_id
      and o.order_status = 'active' and (o.payment_status = 'unpaid' or (o.payment_status = 'mismatch' and public.participation_received_krw(o.id) <= 0))
      and o.expires_at is not null and o.expires_at <= now()
      and o.inventory_released_at is null
    returning o.id
  )
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id)
  select null, 'system', 'participation.expire', 'order', due.id::text from due;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.participation_expire_due()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  r record;
  v_total integer := 0;
begin
  for r in
    select distinct o.campaign_id
    from public.orders o
    where o.order_status = 'active' and (o.payment_status = 'unpaid' or (o.payment_status = 'mismatch' and public.participation_received_krw(o.id) <= 0))
      and o.expires_at is not null and o.expires_at <= now()
    order by o.campaign_id
  loop
    perform 1 from public.campaigns c where c.id = r.campaign_id for update;
    v_total := v_total + public.participation_expire_campaign(r.campaign_id);
  end loop;
  return jsonb_build_object('ok', true, 'expired', v_total);
end;
$$;

create or replace function public.participation_admin_close_shortfall(
  p_actor_id uuid,
  p_campaign_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_campaign public.campaigns%rowtype;
  v_policy public.participation_policy%rowtype;
  v_reason text := nullif(btrim(p_reason), '');
  v_verified bigint;
  r public.orders%rowtype;
  v_res jsonb;
  v_cancelled integer := 0;
  v_refunds integer := 0;
  v_requested integer := 0;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_campaign_id is null or v_reason is null or char_length(v_reason) > 1000 then
    return public.participation_result('INVALID_INPUT', '사유(1~1000자)가 필요합니다.');
  end if;
  select * into v_policy from public.participation_policy pp where pp.id;
  if v_policy.shortfall_action is distinct from 'refund_all' then
    return public.participation_result('POLICY_PENDING', '목표 미달 처리 정책이 전액 환불로 정해져 있지 않습니다.');
  end if;

  select * into v_campaign from public.campaigns c where c.id = p_campaign_id for update;
  if not found then
    return public.participation_result('NOT_OPEN', '캠페인을 찾을 수 없습니다.');
  end if;
  if v_campaign.min_goal_qty is null or v_campaign.goal_basis is distinct from 'verified' then
    return public.participation_result('POLICY_PENDING', '목표 수량이나 목표 기준(입금 확인)이 정해지지 않았습니다.');
  end if;
  if v_campaign.recruitment_status not in ('closed', 'cancelled')
     and (v_campaign.closes_at is null or now() < v_campaign.closes_at) then
    return public.participation_result('CONFLICT', '모집이 아직 끝나지 않았습니다.');
  end if;

  select coalesce(sum(o.quantity), 0) into v_verified from public.orders o
  where o.campaign_id = p_campaign_id and o.payment_status = 'verified'
    and o.order_status in ('active', 'cancellation_requested', 'completed');
  if v_verified >= v_campaign.min_goal_qty and v_campaign.recruitment_status <> 'cancelled' then
    return public.participation_result('CONFLICT', '목표를 달성한 캠페인입니다.', null, false,
      jsonb_build_object('verified_qty', v_verified, 'min_goal_qty', v_campaign.min_goal_qty));
  end if;

  -- R2 다: 확인 요청(reported)이 남아 있으면 멈춘다. 그 돈이 확인되면 목표를 채울 수도 있어서다.
  select count(*) into v_requested from public.orders o
  where o.campaign_id = p_campaign_id and o.payment_status = 'reported' and o.order_status in ('active', 'cancellation_requested');
  if v_requested > 0 then
    return public.participation_result('CONFLICT',
      '입금 확인 요청이 남아 있습니다. 먼저 입금을 확인하거나 내역 없음으로 처리한 뒤 다시 실행해 주세요.', null, false,
      jsonb_build_object('awaiting_payment_check', v_requested, 'verified_qty', v_verified, 'min_goal_qty', v_campaign.min_goal_qty));
  end if;

  if v_campaign.recruitment_status <> 'cancelled' then
    update public.campaigns c set recruitment_status = 'cancelled' where c.id = p_campaign_id;
    insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
    values (p_actor_id, 'admin', 'campaign.shortfall_cancel', 'campaign', p_campaign_id::text, v_reason,
            jsonb_build_object('verified_qty', v_verified, 'min_goal_qty', v_campaign.min_goal_qty));
  end if;

  -- 주문 잠금(캠페인 다음), id 순서
  for r in
    select * from public.orders o
    where o.campaign_id = p_campaign_id and o.order_status in ('active', 'cancellation_requested')
    order by o.id
    for update
  loop
    -- 위에서 확인 요청이 없음을 확인했으므로 미입금·입금 확인·대사 중 주문만 남는다.
    v_res := public.participation_admin_cancel_core(p_actor_id, r, v_reason, 'order.shortfall_cancel');
    if (v_res ->> 'ok')::boolean then
      v_cancelled := v_cancelled + 1;
      -- ZERO-FIX: 받은 돈 0원 주문은 환불 없이 취소되므로 환불 건수에서 뺀다
      if r.payment_status in ('verified', 'mismatch') and public.participation_received_krw(r.id) > 0 then
        v_refunds := v_refunds + 1;
      end if;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'code', null, 'message', '목표 미달로 모집을 취소하고 환불을 접수했습니다.',
    'replay', false, 'order', null,
    'detail', jsonb_build_object('cancelled', v_cancelled, 'refunds_requested', v_refunds,
                                 'verified_qty', v_verified, 'min_goal_qty', v_campaign.min_goal_qty));
end;
$$;

create or replace function public.participation_admin_list_campaigns(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_items jsonb;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 볼 수 있습니다.');
  end if;

  with s as (
    select c.id, c.book_id, b.title as book_title, c.recruitment_status, c.review_status,
           c.opens_at, c.closes_at, c.payment_deadline_at, c.unit_price_krw, c.shipping_fee_krw,
           c.min_goal_qty, c.max_qty, c.goal_basis, c.goal_first_reached_at, c.created_at,
           count(o.id) as orders_total,
           coalesce(sum(o.quantity) filter (where o.order_status in ('active', 'cancellation_requested', 'completed')), 0) as applied_qty,
           coalesce(sum(o.quantity) filter (where o.payment_status = 'verified'
                                              and o.order_status in ('active', 'cancellation_requested', 'completed')), 0) as verified_qty,
           count(o.id) filter (where o.payment_status = 'unpaid' and o.order_status in ('active', 'cancellation_requested')) as awaiting_payment,
           count(o.id) filter (where o.payment_status = 'reported' and o.order_status in ('active', 'cancellation_requested')) as payment_reported,
           count(o.id) filter (where o.payment_status = 'verified' and o.order_status in ('active', 'cancellation_requested', 'completed')) as verified,
           count(o.id) filter (where o.payment_status = 'mismatch' and o.order_status in ('active', 'cancellation_requested')) as mismatch,
           count(o.id) filter (where o.order_status = 'cancellation_requested') as cancellation_requested,
           count(o.id) filter (where o.order_status = 'cancelled') as cancelled,
           count(o.id) filter (where o.order_status = 'expired') as expired,
           count(o.id) filter (where o.refund_status = 'requested') as refund_requested,
           count(o.id) filter (where o.refund_status = 'processing') as refund_processing,
           count(o.id) filter (where o.refund_status = 'completed') as refund_completed,
           count(o.id) filter (where o.refund_status = 'rejected') as refund_rejected,
           -- ZERO-FIX R2: 처리할 일·문제는 신청 거르기 칩과 같은 조건의 "주문 수"(한 주문을 두 번 세지 않음)
           count(o.id) filter (where (o.payment_status = 'reported' and o.order_status in ('active', 'cancellation_requested'))
                                  or o.order_status = 'cancellation_requested' or o.refund_status in ('requested', 'processing')) as todo_orders,
           count(o.id) filter (where (o.payment_status = 'mismatch' and o.order_status in ('active', 'cancellation_requested'))
                                  or o.refund_status = 'rejected') as problem_orders
    from public.campaigns c
    left join public.books b on b.id = c.book_id
    left join public.orders o on o.campaign_id = c.id
    where c.channel = 'direct'
    group by c.id, b.title
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'book_id', s.book_id, 'book_title', s.book_title,
      'recruitment_status', s.recruitment_status, 'review_status', s.review_status,
      'opens_at', s.opens_at, 'closes_at', s.closes_at, 'payment_deadline_at', s.payment_deadline_at,
      'unit_price_krw', s.unit_price_krw, 'shipping_fee_krw', s.shipping_fee_krw,
      'min_goal_qty', s.min_goal_qty, 'max_qty', s.max_qty, 'goal_basis', s.goal_basis,
      'goal_first_reached_at', s.goal_first_reached_at,
      'applied_qty', s.applied_qty, 'verified_qty', s.verified_qty,
      'remaining_qty', case when s.max_qty is null then null else greatest(0, s.max_qty - s.applied_qty) end,
      'goal_reached', case when s.min_goal_qty is null then null else s.verified_qty >= s.min_goal_qty end,
      'recruitment_ended', s.recruitment_status in ('closed', 'cancelled') or (s.closes_at is not null and now() >= s.closes_at),
      -- 미달 전액 환불을 실행할 수 있는 모양(최종 판단은 participation_admin_close_shortfall이 다시 한다)
      -- ZERO-FIX R2: participation_admin_close_shortfall과 같게 목표 기준(verified)이 있어야 후보
      'shortfall_candidate', s.min_goal_qty is not null and coalesce(s.goal_basis = 'verified', false) and s.recruitment_status <> 'cancelled'
                             and (s.recruitment_status = 'closed' or (s.closes_at is not null and now() >= s.closes_at))
                             and s.verified_qty < s.min_goal_qty,
      'counts', jsonb_build_object(
        'orders_total', s.orders_total, 'awaiting_payment', s.awaiting_payment, 'payment_reported', s.payment_reported,
        'verified', s.verified, 'mismatch', s.mismatch, 'cancellation_requested', s.cancellation_requested,
        'cancelled', s.cancelled, 'expired', s.expired,
        'refund_requested', s.refund_requested, 'refund_processing', s.refund_processing,
        'refund_completed', s.refund_completed, 'refund_rejected', s.refund_rejected),
      'todo', s.todo_orders,
      'problem', s.problem_orders
    ) order by s.closes_at asc nulls last, s.created_at desc, s.id), '[]'::jsonb)
  into v_items
  from s;

  return jsonb_build_object('ok', true, 'code', null, 'message', '', 'replay', false, 'order', null,
    'detail', jsonb_build_object(
      'campaigns', v_items,
      'totals', jsonb_build_object(
        'campaigns', jsonb_array_length(v_items),
        'todo', coalesce((select sum((x ->> 'todo')::bigint) from jsonb_array_elements(v_items) x), 0),
        'problem', coalesce((select sum((x ->> 'problem')::bigint) from jsonb_array_elements(v_items) x), 0),
        'payment_reported', coalesce((select sum((x -> 'counts' ->> 'payment_reported')::bigint) from jsonb_array_elements(v_items) x), 0),
        'cancellation_requested', coalesce((select sum((x -> 'counts' ->> 'cancellation_requested')::bigint) from jsonb_array_elements(v_items) x), 0),
        'refund_open', coalesce((select sum((x -> 'counts' ->> 'refund_requested')::bigint + (x -> 'counts' ->> 'refund_processing')::bigint)
                                 from jsonb_array_elements(v_items) x), 0),
        'shortfall_candidates', (select count(*) from jsonb_array_elements(v_items) x where (x ->> 'shortfall_candidate')::boolean)
      ),
      'notifications_failed', (select count(*) from public.notification_outbox n where n.status = 'failed'),
      'notifications_pending', (select count(*) from public.notification_outbox n where n.status = 'pending')
    ));
end;
$$;
-- <<<<< 20261209190000_participation_zero_payment_fix.sql 끝

commit;
