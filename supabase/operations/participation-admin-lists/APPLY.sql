-- 관리자 캠페인 목록·신청 거르기·실패 알림 다시 보내기 운영 적용(주인님 운영 DB 적용 승인 뒤에만). BE-ADMIN-PARTICIPATION-API, 2026-12-09 Claude-backend
-- 순서: PRECHECK.sql(ok_to_apply = true) → 이 파일 → PRECHECK.sql(applied_ok = true). R5(participation-refund-reopen)가 먼저 적용돼 있어야 한다.
-- 한 트랜잭션. 아래 migration을 바이트 그대로 붙였다(자체 멈춤: R5 없음, 새 객체 이미 있음). 손으로 고치지 않는다.
-- 포함: 20261209180000_participation_admin_lists_retry.sql  sha256 9de3d0da026707bc6c38b2d1d0afcf8795787de81bd1a44af0756c5e07a22ec7

begin;

-- >>>>> 20261209180000_participation_admin_lists_retry.sql 시작
-- BE-ADMIN-PARTICIPATION-API: 관리자 참여·입금 화면 서버 기능 3가지(Design 시안 대응표 §3 Backend 몫)
-- 2026-12-09 Claude-backend. 기준: R5(20261209170000) 위.
--
-- 1. participation_admin_list_campaigns: 첫 화면 캠페인 카드와 "오늘 처리할 일" 숫자
-- 2. participation_admin_search_orders: 신청 목록 서버 거르기(캠페인·상태 묶음·기간, 쪽 나누기)
-- 3. notification_outbox_admin_retry: 실패 알림 다시 보내기(failed → pending, 관리자만, 사유 필수, 감사, 알림마다 3번까지)
-- 4. 신청 줄에 반려 기록 유무·아직 돌려줄 돈·반려 취소·늦은 돈 단추 조건(운영의 participation_admin_list_orders는 그대로, 거르기 함수 줄에만)
--
-- 기존 함수·표·제약·권한은 하나도 바꾸지 않는다(새 함수 4개 + 새 색인 1개). 실거래 스위치는 그대로 꺼짐(서버가 DB를 안 부름).
-- 실제 발송은 여전히 없다(다시 보내기는 "보낼 차례"로 되돌리기만 한다).

do $guard$
begin
  if to_regclass('public.notification_outbox') is null
     or not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public' and p.proname = 'participation_admin_reopen_refund') then
    raise exception '관리자 목록 멈춤: F03~F05와 R5가 적용된 DB가 아닙니다.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public'
               and p.proname in ('participation_admin_list_campaigns', 'participation_admin_search_orders',
                                 'participation_admin_order_json', 'notification_outbox_admin_retry'))
     or to_regclass('public.orders_created_at_idx') is not null then
    raise exception '관리자 목록 멈춤: 이미 있는 새 객체가 있습니다.' using errcode = 'check_violation';
  end if;
end;
$guard$;

-- 기간 거르기·최근 순 쪽 나누기용
create index orders_created_at_idx on public.orders (created_at desc, id desc);

-- ---------------------------------------------------------------------
-- 신청 한 줄 모양(participation_admin_list_orders의 줄 + 캠페인·책 제목 + R5 반려 기록·돌려줄 돈 칸). 내부용
-- ---------------------------------------------------------------------
create or replace function public.participation_admin_order_json(o public.orders)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', o.id, 'campaign_id', o.campaign_id, 'book_title', b.title,
    'user_id', o.user_id, 'display_name', p.display_name,
    'quantity', o.quantity, 'total_krw', o.total_krw,
    'order_status', o.order_status, 'payment_status', o.payment_status,
    'fulfillment_status', o.fulfillment_status, 'refund_status', o.refund_status,
    'expires_at', o.expires_at, 'version', o.version, 'created_at', o.created_at,
    'received_krw', m.received,
    'member_note', (select pr.member_note from public.payment_records pr
                     where pr.order_id = o.id and pr.member_note is not null order by pr.created_at desc, pr.id desc limit 1),
    'refund', (select jsonb_build_object('id', rf.id, 'amount_krw', rf.amount_krw, 'status', rf.status)
               from public.refunds rf where rf.order_id = o.id order by rf.created_at desc, rf.id desc limit 1),
    -- R5 화면용(Design 대응표 R2 Backend 몫 5): 반려 기록 유무·돌려준 돈·아직 돌려줄 돈·단추 보일 조건
    'has_rejected_refund', m.has_rejected,
    'refunded_krw', m.refunded,
    'refundable_krw', greatest(0, m.received - m.refunded),
    'can_reopen_refund', o.refund_status in ('rejected', 'completed') and m.has_rejected and m.received - m.refunded > 0,
    'can_record_late_payment', o.order_status in ('cancelled', 'expired') and o.refund_status in ('completed', 'rejected')
  )
  from (
    select public.participation_received_krw(o.id) as received,
           (select coalesce(sum(r.amount_krw), 0) from public.refunds r where r.order_id = o.id and r.status = 'completed') as refunded,
           exists (select 1 from public.refunds r where r.order_id = o.id and r.status = 'rejected') as has_rejected
  ) m
  left join public.profiles p on p.id = o.user_id
  left join public.campaigns c on c.id = o.campaign_id
  left join public.books b on b.id = c.book_id;
$$;

-- ---------------------------------------------------------------------
-- 1. 관리자 캠페인 목록과 현황 숫자
--    직접 판매(channel = 'direct') 캠페인만. 마감이 가까운 순(마감 없음은 뒤), 같으면 최근 만든 순.
--    처리할 일(todo) = 입금했다고 알림 + 취소 요청 + 환불 접수 + 환불 진행 중 (시안의 주황 딱지)
--    문제(problem) = 금액 다름(진행 중 신청) + 환불 반려 (시안의 빨강 딱지)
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
           count(o.id) filter (where o.refund_status = 'rejected') as refund_rejected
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
      'shortfall_candidate', s.min_goal_qty is not null and s.recruitment_status <> 'cancelled'
                             and (s.recruitment_status = 'closed' or (s.closes_at is not null and now() >= s.closes_at))
                             and s.verified_qty < s.min_goal_qty,
      'counts', jsonb_build_object(
        'orders_total', s.orders_total, 'awaiting_payment', s.awaiting_payment, 'payment_reported', s.payment_reported,
        'verified', s.verified, 'mismatch', s.mismatch, 'cancellation_requested', s.cancellation_requested,
        'cancelled', s.cancelled, 'expired', s.expired,
        'refund_requested', s.refund_requested, 'refund_processing', s.refund_processing,
        'refund_completed', s.refund_completed, 'refund_rejected', s.refund_rejected),
      'todo', s.payment_reported + s.cancellation_requested + s.refund_requested + s.refund_processing,
      'problem', s.mismatch + s.refund_rejected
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
-- 2. 신청 목록 서버 거르기
--    p_campaign_id: null이면 모든 캠페인
--    p_filter: all · todo · problem · unpaid · verified · cancelled · refund (시안 거르기 칩)
--      todo      = 입금했다고 알림(진행 중 신청) · 취소 요청 · 환불 접수 · 환불 진행 중
--      problem   = 금액 다름(진행 중 신청) · 환불 반려
--      unpaid    = 입금 전(진행 중 신청)
--      verified  = 입금 확인(진행 중·완료 신청)
--      cancelled = 취소됨 · 기한 지남
--      refund    = 환불 상태가 있음(접수·진행·끝·반려)
--    p_from <= 신청 시각 < p_to (둘 다 선택). 최근 신청 순. 한 쪽 1~200, 건너뛰기 0~100000.
--    결과: items, total(거른 뒤 전체 수), has_more, filter_counts(같은 캠페인·기간에서 칩마다 수)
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
    (select coalesce(jsonb_agg(public.participation_admin_order_json(x.o) order by (x.o).created_at desc, (x.o).id desc), '[]'::jsonb)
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
-- 3. 실패 알림 다시 보내기(failed → pending). 보낸 알림·취소한 알림은 거절. 보낼 차례는 그대로(replay).
--    알림마다 관리자 다시 보내기는 3번까지(감사 기록 notification.retry 수로 셈). 넘으면 CONFLICT.
--    발송 횟수(attempts)·마지막 오류(last_error)는 기록으로 남긴다.
-- ---------------------------------------------------------------------
create or replace function public.notification_outbox_admin_retry(p_actor_id uuid, p_id uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_max_retries constant integer := 3;
  v_reason text := nullif(btrim(p_reason), '');
  v_row public.notification_outbox%rowtype;
  v_done integer;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_id is null or v_reason is null or char_length(v_reason) > 500 then
    return public.participation_result('INVALID_INPUT', '알림 번호와 다시 보내는 사유(1~500자)가 필요합니다.');
  end if;
  select * into v_row from public.notification_outbox n where n.id = p_id for update;
  if not found then
    return public.participation_result('INVALID_INPUT', '알림을 찾을 수 없습니다.');
  end if;
  select count(*) into v_done from public.audit_events a
  where a.action = 'notification.retry' and a.target_type = 'notification' and a.target_id = p_id::text;
  if v_row.status = 'pending' then
    return jsonb_build_object('ok', true, 'code', null, 'message', '이미 보낼 차례인 알림입니다.', 'replay', true, 'order', null,
      'detail', jsonb_build_object('id', v_row.id, 'status', v_row.status, 'retry_count', v_done, 'retry_max', c_max_retries));
  end if;
  if v_row.status = 'sent' then
    return public.participation_result('INVALID_TRANSITION', '이미 보낸 알림은 다시 보낼 수 없습니다.');
  end if;
  if v_row.status = 'cancelled' then
    return public.participation_result('INVALID_TRANSITION', '취소한 알림은 다시 보낼 수 없습니다.');
  end if;
  if v_done >= c_max_retries then
    return public.participation_result('CONFLICT', '이 알림은 다시 보내기를 이미 ' || c_max_retries || '번 했습니다. 내용을 확인한 뒤 취소해 주세요.',
      null, false, jsonb_build_object('id', v_row.id, 'retry_count', v_done, 'retry_max', c_max_retries));
  end if;
  update public.notification_outbox n set status = 'pending' where n.id = p_id returning * into v_row;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'notification.retry', 'notification', p_id::text, v_reason,
          jsonb_build_object('kind', v_row.kind, 'attempts', v_row.attempts, 'last_error', v_row.last_error, 'retry_no', v_done + 1));
  return jsonb_build_object('ok', true, 'code', null, 'message', '알림을 보낼 차례로 되돌렸습니다.', 'replay', false, 'order', null,
    'detail', jsonb_build_object('id', v_row.id, 'status', v_row.status, 'retry_count', v_done + 1, 'retry_max', c_max_retries));
end;
$$;

-- ---------------------------------------------------------------------
-- 권한: 내부 함수는 아무도, API 세 개는 service_role만
-- ---------------------------------------------------------------------
revoke all on function public.participation_admin_order_json(public.orders) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_list_campaigns(uuid) from public, anon, authenticated, service_role;
revoke all on function public.participation_admin_search_orders(uuid, uuid, text, timestamptz, timestamptz, integer, integer)
  from public, anon, authenticated, service_role;
revoke all on function public.notification_outbox_admin_retry(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.participation_admin_list_campaigns(uuid) to service_role;
grant execute on function public.participation_admin_search_orders(uuid, uuid, text, timestamptz, timestamptz, integer, integer) to service_role;
grant execute on function public.notification_outbox_admin_retry(uuid, uuid, text) to service_role;
-- <<<<< 20261209180000_participation_admin_lists_retry.sql 끝

commit;
