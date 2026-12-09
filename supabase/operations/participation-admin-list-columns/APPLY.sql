-- ADMIN-LIST-COLUMNS APPLY: migration 20261209230000_participation_admin_list_columns.sql 바이트 그대로를 한 트랜잭션으로. 자체 멈춤 조건은 migration 머리.
begin;
-- =====================================================================
-- BE-ADMIN-LIST-COLUMNS (Claude-backend, 2026-12-09)
-- 지시: Claude-master msg_38f66a366d40(Front ADMIN-R3 요청 msg_deb744f13898). 읽기 칸 둘만 더한다. 표·권한 변경 없음.
-- 앞 조건: 회원 R2(20261209200000, campaigns.payment_account_id)·R3(20261209210000, participation_refund_accounts) 적용됨.
--
-- 1. participation_admin_list_campaigns: 캠페인마다 payment_account_id(비면 null = 사이트 기본 계좌).
-- 2. participation_admin_search_orders: 줄마다 refund_account_submitted(boolean).
--    환불이 접수·진행(requested·processing)이고 회원이 계좌를 적었을 때만 true. 계좌 값·끝자리는 싣지 않는다.
-- 운영에 이미 적용된 두 함수(admin-lists 묶음 180000, 0원 수정 190000)는 그 파일을 고치지 않고 여기서 다시 만든다.
-- =====================================================================

do $guard$
begin
  if to_regclass('public.participation_refund_accounts') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'campaigns' and column_name = 'payment_account_id') then
    raise exception 'ADMIN-LIST-COLUMNS 멈춤: 회원 R2·R3 migration이 먼저 적용돼야 합니다.' using errcode = 'check_violation';
  end if;
  -- 바꿀 함수가 예상한 판인지(운영은 CRLF일 수 있어 줄끝을 맞춘 뒤 비교)
  if (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_list_campaigns(uuid)')) is distinct from '9bb20225bc8ce675ab936f6fe49f1ba3'
     or (select md5(replace(p.prosrc, chr(13), '')) from pg_proc p where p.oid = to_regprocedure('public.participation_admin_search_orders(uuid, uuid, text, timestamptz, timestamptz, integer, integer)')) is distinct from '2a696734c491415e0992e20c55f8538e' then
    raise exception 'ADMIN-LIST-COLUMNS 멈춤: 바꿀 함수(캠페인 목록·신청 검색)가 예상한 판이 아닙니다.' using errcode = 'check_violation';
  end if;
end;
$guard$;

-- ---------------------------------------------------------------------
-- 1. 캠페인 목록: payment_account_id 한 칸
-- ---------------------------------------------------------------------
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
    select c.id, c.book_id, b.title as book_title, c.recruitment_status, c.review_status, c.payment_account_id,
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
      -- ADMIN-LIST-COLUMNS: 이 캠페인의 입금 계좌(비면 null = 사이트 기본 계좌). 계좌 번호가 아니라 계좌 줄 번호만.
      'payment_account_id', s.payment_account_id,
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

-- ---------------------------------------------------------------------
-- 2. 신청 검색: 줄마다 refund_account_submitted
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_search_orders(
  p_actor_id uuid,
  p_campaign_id uuid default null,
  p_filter text default 'all',
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_filter text := coalesce(p_filter, 'all');
  v_total bigint;
  v_items jsonb;
  v_counts jsonb;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 볼 수 있습니다.');
  end if;
  if v_filter not in ('all', 'todo', 'problem', 'unpaid', 'verified', 'cancelled', 'refund')
     or p_limit is null or p_limit < 1 or p_limit > 200
     or p_offset is null or p_offset < 0 or p_offset > 100000
     or (p_from is not null and p_to is not null and p_from >= p_to) then
    return public.participation_result('INVALID_INPUT', '거르기(all·todo·problem·unpaid·verified·cancelled·refund), 기간(시작 < 끝), 개수(1~200), 건너뛰기(0~100000)를 확인해 주세요.');
  end if;

  with base as (
    select o,
           (o.payment_status = 'reported' and o.order_status in ('active', 'cancellation_requested'))
             or o.order_status = 'cancellation_requested' or o.refund_status in ('requested', 'processing') as todo,
           (o.payment_status = 'mismatch' and o.order_status in ('active', 'cancellation_requested')) or o.refund_status = 'rejected' as problem,
           o.payment_status = 'unpaid' and o.order_status in ('active', 'cancellation_requested') as unpaid,
           o.payment_status = 'verified' and o.order_status in ('active', 'cancellation_requested', 'completed') as verified,
           o.order_status in ('cancelled', 'expired') as cancelled,
           o.refund_status <> 'none' as refund
    from public.orders o
    where (p_campaign_id is null or o.campaign_id = p_campaign_id)
      and (p_from is null or o.created_at >= p_from)
      and (p_to is null or o.created_at < p_to)
  ),
  picked as (
    select b.*, case v_filter when 'all' then true when 'todo' then b.todo when 'problem' then b.problem
      when 'unpaid' then b.unpaid when 'verified' then b.verified when 'cancelled' then b.cancelled else b.refund end as hit
    from base b
  )
  select
    (select jsonb_build_object(
       'all', count(*), 'todo', count(*) filter (where p.todo), 'problem', count(*) filter (where p.problem),
       'unpaid', count(*) filter (where p.unpaid), 'verified', count(*) filter (where p.verified),
       'cancelled', count(*) filter (where p.cancelled), 'refund', count(*) filter (where p.refund)) from picked p),
    (select count(*) from picked p where p.hit),
    -- ADMIN-LIST-COLUMNS: 회원이 환불 계좌를 적었는지(환불 접수·진행 중일 때만 참). 계좌 값·끝자리는 싣지 않는다.
    (select coalesce(jsonb_agg(public.participation_admin_order_json(x.o) || jsonb_build_object('refund_account_submitted',
              (x.o).refund_status in ('requested', 'processing')
              and exists (select 1 from public.participation_refund_accounts ra where ra.order_id = (x.o).id))
            order by (x.o).created_at desc, (x.o).id desc), '[]'::jsonb)
     from (select p.o from picked p where p.hit order by (p.o).created_at desc, (p.o).id desc limit p_limit offset p_offset) x)
  into v_counts, v_total, v_items;

  return jsonb_build_object('ok', true, 'code', null, 'message', '', 'replay', false, 'order', null,
    'detail', jsonb_build_object(
      'items', v_items, 'total', v_total, 'limit', p_limit, 'offset', p_offset,
      'has_more', p_offset + jsonb_array_length(v_items) < v_total,
      'filter', v_filter, 'filter_counts', v_counts));
end;
$$;

-- ---------------------------------------------------------------------
-- 권한: 그대로(service_role만)
-- ---------------------------------------------------------------------
revoke all on function public.participation_admin_list_campaigns(uuid) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_search_orders(uuid, uuid, text, timestamptz, timestamptz, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.participation_admin_list_campaigns(uuid) to service_role;
grant execute on function public.participation_admin_search_orders(uuid, uuid, text, timestamptz, timestamptz, integer, integer) to service_role;
commit;
