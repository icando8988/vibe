-- =====================================================================
-- F05 운영 알림 대기열(outbox) (BE-F05-NOTIFICATION-OUTBOX)
-- 2026-12-09 · Claude-backend · 배정 msg_50e3e1b44741 3번(Claude-master)
-- 원칙: 실제 메일 발송은 SMTP 키·발송 도메인 전이라 하지 않는다. 보낼 알림을 쌓아 두는 대기열까지만.
--       발송기(대기열을 읽어 보내는 일)는 만들지 않는다. 운영 적용은 별도 승인. 실거래 스위치 꺼짐 그대로.
--
-- 무엇을 쌓나(주문·캠페인 상태가 바뀔 때 DB 트리거가 한 줄씩)
--   회원에게: 신청 접수(입금 안내), 입금 확인, 금액 대조 필요, 입금 내역 없음, 취소됨, 기한 지나 풀림,
--             환불 접수·완료·반려, 목표 달성
--   관리자에게: 입금 확인 요청 들어옴, 취소 요청 들어옴, 금액 대조 필요, 목표 달성, 모집 취소
-- 원칙
--   * 같은 사건은 한 번만: event_key 고유(주문 사건은 종류 + 주문 + 바뀐 뒤 version, 캠페인 사건은 종류 + 캠페인 [+ 회원]).
--   * 연락처(메일·전화) 원문을 담지 않는다. 받는 사람은 회원 번호(recipient_user_id) 또는 관리자 전체(admins).
--     발송기가 보낼 때 그때의 주소를 찾는다(주소가 바뀌어도 옛 주소로 보내지 않음, 탈퇴 회원 주소를 대기열에 남기지 않음).
--   * payload에는 번호·수량·금액·상태만. 계좌번호 같은 금융 원문 없음.
--   * 쓰기는 트리거와 관리자 함수만. service_role은 읽기만, 클라이언트 역할은 아무 권한 없음.
--   * 보호 트리거: 지우기 금지, 내용 바꾸기 금지, 끝난 알림(sent·cancelled) 바꾸기 금지.
--   * 상태: pending(보낼 차례) → sent(보냄) / failed(실패, 다시 pending 가능) / cancelled(관리자가 취소).
--     이번에는 sent로 바꾸는 함수가 없다(발송기 없음).
--
-- 관리자 함수(service_role 전용 SECURITY DEFINER, 결과는 F03·F04와 같은 jsonb 모양)
--   notification_outbox_admin_list(p_actor_id, p_status, p_limit)   목록 + 상태별 개수
--   notification_outbox_admin_cancel(p_actor_id, p_id, p_reason)    보낼 차례 알림 취소(사유 필수)
--
-- 덧붙임(F04 R2 재검수 살펴볼 점, msg_a3312b061a1a): 주문·입금·환불·알림 표는 표 전체 비우기(truncate)도 막는다.
--   줄 단위 보호 트리거는 truncate에 걸리지 않아 소유자 권한 SQL 실수로 기록이 통째로 사라질 수 있었다.
--   문장 단위 before truncate 트리거(자료실·배포 표와 같은 모양). orders를 cascade로 비우면 딸린 표의 트리거도 걸린다.
--
-- R2(검수 TEST-BE-F05-OUTBOX-QA, 배정 msg_e61e374f0a63): 알림 쓰기 실패가 돈 처리를 막지 않는다.
--   대기열 쓰기(notification_enqueue)와 주문·캠페인 알림 트리거 본문을 begin … exception으로 감싸, 어떤 오류여도
--   입금 확인·환불·취소·만료·미달 처리는 끝까지 간다. 대신 못 쌓은 사실은 notification_failures에 남긴다
--   (사건 키·종류·주문·캠페인 번호·오류 코드·제약 이름만, 연락처·payload·오류 문장 원문 없음, 같은 사건 키는 한 번만).
--   관리자 목록에 실패 개수와 최근 실패가 보인다. 원자성(알림이 절대 안 빠짐)보다 돈 처리를 앞세운 선택이다.
--
-- 되돌리기: 트리거(orders·campaigns 알림, 대기열·실패 기록 보호, truncate 막기 5개)와 함수, 표 notification_outbox·notification_failures를 지운다.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. 돈·알림 기록 표 전체 비우기 막기
-- ---------------------------------------------------------------------
create or replace function public.participation_no_truncate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'PARTICIPATION_TRUNCATE_FORBIDDEN: %', tg_table_name using errcode = '42501';
end;
$$;

create trigger orders_no_truncate before truncate on public.orders
  for each statement execute function public.participation_no_truncate();
create trigger payment_records_no_truncate before truncate on public.payment_records
  for each statement execute function public.participation_no_truncate();
create trigger refunds_no_truncate before truncate on public.refunds
  for each statement execute function public.participation_no_truncate();

create table public.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,   -- 쌓인 순서(발송기는 이 순서로 보냄)
  event_key text not null unique check (char_length(event_key) between 1 and 200),
  kind text not null check (kind in (
    'member.order_applied', 'member.payment_verified', 'member.payment_mismatch', 'member.payment_report_rejected',
    'member.order_cancelled', 'member.order_expired', 'member.refund_requested', 'member.refund_completed',
    'member.refund_rejected', 'member.goal_reached',
    'admin.payment_reported', 'admin.cancellation_requested', 'admin.payment_mismatch', 'admin.goal_reached',
    'admin.campaign_cancelled'
  )),
  audience text not null check (audience in ('member', 'admins')),
  recipient_user_id uuid,
  order_id uuid,
  campaign_id uuid,
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text check (last_error is null or char_length(last_error) <= 500),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 500),
  constraint notification_outbox_audience_recipient check (
    (audience = 'member' and recipient_user_id is not null) or (audience = 'admins' and recipient_user_id is null)
  ),
  constraint notification_outbox_kind_audience check (split_part(kind, '.', 1) = case audience when 'member' then 'member' else 'admin' end),
  constraint notification_outbox_sent_fields check (status <> 'sent' or sent_at is not null),
  constraint notification_outbox_cancel_fields check (
    status <> 'cancelled' or (cancelled_at is not null and cancel_reason is not null)
  )
);

create index notification_outbox_status_seq on public.notification_outbox (status, seq);
create index notification_outbox_order on public.notification_outbox (order_id);

alter table public.notification_outbox enable row level security;
revoke all on table public.notification_outbox from public, anon, authenticated, service_role;
grant select on table public.notification_outbox to service_role;

-- ---------------------------------------------------------------------
-- 대기열 보호
-- ---------------------------------------------------------------------
create or replace function public.notification_outbox_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'notification_outbox rows cannot be deleted' using errcode = 'check_violation';
  end if;
  if row(new.id, new.seq, new.event_key, new.kind, new.audience, new.recipient_user_id, new.order_id, new.campaign_id, new.payload, new.created_at)
     is distinct from
     row(old.id, old.seq, old.event_key, old.kind, old.audience, old.recipient_user_id, old.order_id, old.campaign_id, old.payload, old.created_at) then
    raise exception 'notification_outbox content is immutable' using errcode = 'check_violation';
  end if;
  if old.status in ('sent', 'cancelled') and row(new.*) is distinct from row(old.*) then
    raise exception 'notification_outbox % is terminal', old.status using errcode = 'check_violation';
  end if;
  if new.status <> old.status and not (
       (old.status = 'pending' and new.status in ('sent', 'failed', 'cancelled'))
       or (old.status = 'failed' and new.status in ('pending', 'cancelled'))) then
    raise exception 'notification_outbox status % -> % not allowed', old.status, new.status using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger notification_outbox_guard before update or delete on public.notification_outbox
  for each row execute function public.notification_outbox_guard();
create trigger notification_outbox_no_truncate before truncate on public.notification_outbox
  for each statement execute function public.participation_no_truncate();

-- ---------------------------------------------------------------------
-- R2: 알림을 못 쌓은 기록(돈 처리는 계속 가고, 못 쌓은 사실만 남김)
--   연락처·payload·오류 문장 원문은 담지 않는다(오류 문장에 행 값이 들어갈 수 있음). 오류 코드와 제약 이름만.
--   같은 사건 키는 한 번만(다시 불러도 늘지 않음).
-- ---------------------------------------------------------------------
create table public.notification_failures (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity unique,
  event_key text not null unique check (char_length(event_key) between 1 and 200),
  kind text check (kind is null or char_length(kind) <= 100),
  order_id uuid,
  campaign_id uuid,
  error_code text not null check (char_length(error_code) <= 10),
  constraint_name text check (constraint_name is null or char_length(constraint_name) <= 100),
  created_at timestamptz not null default now()
);

alter table public.notification_failures enable row level security;
revoke all on table public.notification_failures from public, anon, authenticated, service_role;
grant select on table public.notification_failures to service_role;

create or replace function public.notification_failures_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'notification_failures rows are append-only' using errcode = 'check_violation';
end;
$$;

create trigger notification_failures_guard before update or delete on public.notification_failures
  for each row execute function public.notification_failures_guard();
create trigger notification_failures_no_truncate before truncate on public.notification_failures
  for each statement execute function public.participation_no_truncate();

-- 실패 기록 남기기. 이것마저 실패하면 경고만 내고 원래 처리는 계속한다(돈 처리 우선).
create or replace function public.notification_record_failure(
  p_event_key text,
  p_kind text,
  p_order_id uuid,
  p_campaign_id uuid,
  p_error_code text,
  p_constraint text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  insert into public.notification_failures (event_key, kind, order_id, campaign_id, error_code, constraint_name)
  values (left(coalesce(p_event_key, 'unknown'), 200), left(p_kind, 100), p_order_id, p_campaign_id,
          left(coalesce(p_error_code, 'XXXXX'), 10), left(p_constraint, 100))
  on conflict (event_key) do nothing;
exception when others then
  raise warning 'notification failure could not be recorded (%)', sqlstate;
end;
$$;

-- ---------------------------------------------------------------------
-- 쌓기 도움 함수(같은 event_key는 조용히 건너뜀). R2: 어떤 오류가 나도 원래 처리를 막지 않고 실패 기록을 남긴다.
-- ---------------------------------------------------------------------
create or replace function public.notification_enqueue(
  p_event_key text,
  p_kind text,
  p_recipient uuid,
  p_order_id uuid,
  p_campaign_id uuid,
  p_payload jsonb
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_state text;
  v_constraint text;
begin
  insert into public.notification_outbox (event_key, kind, audience, recipient_user_id, order_id, campaign_id, payload)
  values (p_event_key, p_kind, case when p_kind like 'member.%' then 'member' else 'admins' end,
          case when p_kind like 'member.%' then p_recipient else null end, p_order_id, p_campaign_id, coalesce(p_payload, '{}'::jsonb))
  on conflict (event_key) do nothing;
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  perform public.notification_record_failure(p_event_key, p_kind, p_order_id, p_campaign_id, v_state, nullif(v_constraint, ''));
end;
$$;

-- ---------------------------------------------------------------------
-- 주문 알림 트리거
-- ---------------------------------------------------------------------
create or replace function public.orders_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base jsonb;
  v_suffix text;
  v_refund bigint;
  v_state text;
  v_constraint text;
begin
  v_base := jsonb_build_object('order_id', new.id, 'campaign_id', new.campaign_id, 'quantity', new.quantity,
    'total_krw', new.total_krw, 'order_status', new.order_status, 'payment_status', new.payment_status,
    'refund_status', new.refund_status, 'version', new.version);

  if tg_op = 'INSERT' then
    perform public.notification_enqueue('member.order_applied:' || new.id, 'member.order_applied', new.user_id, new.id,
      new.campaign_id, v_base || jsonb_build_object('expires_at', new.expires_at));
    return null;
  end if;

  v_suffix := ':' || new.id || ':v' || new.version;

  if new.payment_status is distinct from old.payment_status then
    if new.payment_status = 'reported' then
      perform public.notification_enqueue('admin.payment_reported' || v_suffix, 'admin.payment_reported', null, new.id, new.campaign_id, v_base);
    elsif new.payment_status = 'verified' then
      perform public.notification_enqueue('member.payment_verified' || v_suffix, 'member.payment_verified', new.user_id, new.id, new.campaign_id,
        v_base || jsonb_build_object('received_total_krw', public.participation_received_krw(new.id)));
    elsif new.payment_status = 'mismatch' then
      v_base := v_base || jsonb_build_object('received_total_krw', public.participation_received_krw(new.id));
      perform public.notification_enqueue('member.payment_mismatch' || v_suffix, 'member.payment_mismatch', new.user_id, new.id, new.campaign_id, v_base);
      perform public.notification_enqueue('admin.payment_mismatch' || v_suffix, 'admin.payment_mismatch', null, new.id, new.campaign_id, v_base);
    elsif new.payment_status = 'unpaid' and old.payment_status = 'reported' then
      perform public.notification_enqueue('member.payment_report_rejected' || v_suffix, 'member.payment_report_rejected', new.user_id, new.id,
        new.campaign_id, v_base);
    end if;
  end if;

  if new.order_status is distinct from old.order_status then
    if new.order_status = 'cancelled' then
      perform public.notification_enqueue('member.order_cancelled' || v_suffix, 'member.order_cancelled', new.user_id, new.id, new.campaign_id, v_base);
    elsif new.order_status = 'expired' then
      perform public.notification_enqueue('member.order_expired' || v_suffix, 'member.order_expired', new.user_id, new.id, new.campaign_id, v_base);
    elsif new.order_status = 'cancellation_requested' then
      perform public.notification_enqueue('admin.cancellation_requested' || v_suffix, 'admin.cancellation_requested', null, new.id,
        new.campaign_id, v_base);
    end if;
  end if;

  if new.refund_status is distinct from old.refund_status and new.refund_status in ('requested', 'completed', 'rejected') then
    select r.amount_krw into v_refund from public.refunds r where r.order_id = new.id order by r.created_at desc, r.id desc limit 1;
    perform public.notification_enqueue('member.refund_' || new.refund_status || v_suffix, 'member.refund_' || new.refund_status,
      new.user_id, new.id, new.campaign_id, v_base || jsonb_build_object('refund_amount_krw', v_refund));
  end if;
  return null;
exception when others then
  -- R2: 알림 만들기 중 어떤 오류도 주문 처리를 막지 않는다. 못 쌓은 사실만 남긴다.
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  perform public.notification_record_failure('trigger.orders_notify:' || new.id || ':v' || new.version, null, new.id, new.campaign_id,
    v_state, nullif(v_constraint, ''));
  return null;
end;
$$;

create trigger orders_notify after insert or update on public.orders
  for each row execute function public.orders_notify();

-- ---------------------------------------------------------------------
-- 캠페인 알림 트리거: 목표 첫 달성(관리자 + 진행 중 신청 회원 각각), 모집 취소(관리자)
-- ---------------------------------------------------------------------
create or replace function public.campaigns_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
  v_state text;
  v_constraint text;
  v_user uuid;
begin
  v_payload := jsonb_build_object('campaign_id', new.id, 'min_goal_qty', new.min_goal_qty, 'recruitment_status', new.recruitment_status);
  if old.goal_first_reached_at is null and new.goal_first_reached_at is not null then
    perform public.notification_enqueue('admin.goal_reached:' || new.id, 'admin.goal_reached', null, null, new.id, v_payload);
    for v_user in
      select distinct o.user_id from public.orders o
      where o.campaign_id = new.id and o.order_status in ('active', 'cancellation_requested')
      order by o.user_id
    loop
      perform public.notification_enqueue('member.goal_reached:' || new.id || ':' || v_user, 'member.goal_reached', v_user, null, new.id, v_payload);
    end loop;
  end if;
  if new.recruitment_status = 'cancelled' and old.recruitment_status is distinct from 'cancelled' then
    perform public.notification_enqueue('admin.campaign_cancelled:' || new.id, 'admin.campaign_cancelled', null, null, new.id, v_payload);
  end if;
  return null;
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  perform public.notification_record_failure('trigger.campaigns_notify:' || new.id || ':' || coalesce(new.goal_first_reached_at::text, '-')
    || ':' || new.recruitment_status, null, null, new.id, v_state, nullif(v_constraint, ''));
  return null;
end;
$$;

create trigger campaigns_notify after update of goal_first_reached_at, recruitment_status on public.campaigns
  for each row execute function public.campaigns_notify();

-- ---------------------------------------------------------------------
-- 관리자 목록
-- ---------------------------------------------------------------------
create or replace function public.notification_outbox_admin_list(
  p_actor_id uuid,
  p_status text default 'pending',
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 볼 수 있습니다.');
  end if;
  if (p_status is not null and p_status not in ('pending', 'sent', 'failed', 'cancelled'))
     or p_limit is null or p_limit < 1 or p_limit > 500 then
    return public.participation_result('INVALID_INPUT', '상태(pending·sent·failed·cancelled 또는 전체)와 개수(1~500)를 확인해 주세요.');
  end if;
  return jsonb_build_object('ok', true, 'code', null, 'message', '', 'replay', false, 'order', null,
    'detail', jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', n.id, 'seq', n.seq, 'kind', n.kind, 'audience', n.audience, 'recipient_user_id', n.recipient_user_id,
          'recipient_name', p.display_name, 'order_id', n.order_id, 'campaign_id', n.campaign_id, 'payload', n.payload,
          'status', n.status, 'attempts', n.attempts, 'created_at', n.created_at, 'sent_at', n.sent_at,
          'cancelled_at', n.cancelled_at, 'cancel_reason', n.cancel_reason
        ) order by n.seq)
        from (
          select * from public.notification_outbox x
          where p_status is null or x.status = p_status
          order by x.seq
          limit p_limit
        ) n
        left join public.profiles p on p.id = n.recipient_user_id
      ), '[]'::jsonb),
      'counts', (
        select jsonb_build_object(
          'pending', count(*) filter (where x.status = 'pending'),
          'sent', count(*) filter (where x.status = 'sent'),
          'failed', count(*) filter (where x.status = 'failed'),
          'cancelled', count(*) filter (where x.status = 'cancelled'))
        from public.notification_outbox x
      ),
      'sending_enabled', false,
      -- R2: 못 쌓은 알림(최근 50개, 쌓인 순서 거꾸로)과 전체 개수
      'failures_total', (select count(*) from public.notification_failures),
      'failures', coalesce((
        select jsonb_agg(jsonb_build_object('id', f.id, 'event_key', f.event_key, 'kind', f.kind, 'order_id', f.order_id,
          'campaign_id', f.campaign_id, 'error_code', f.error_code, 'constraint_name', f.constraint_name, 'created_at', f.created_at)
          order by f.seq desc)
        from (select * from public.notification_failures x order by x.seq desc limit 50) f
      ), '[]'::jsonb)
    ));
end;
$$;

-- ---------------------------------------------------------------------
-- 관리자 알림 취소(보낼 차례·실패 알림만, 사유 필수)
-- ---------------------------------------------------------------------
create or replace function public.notification_outbox_admin_cancel(p_actor_id uuid, p_id uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
  v_row public.notification_outbox%rowtype;
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  if p_id is null or v_reason is null or char_length(v_reason) > 500 then
    return public.participation_result('INVALID_INPUT', '알림 번호와 취소 사유(1~500자)가 필요합니다.');
  end if;
  select * into v_row from public.notification_outbox n where n.id = p_id for update;
  if not found then
    return public.participation_result('INVALID_INPUT', '알림을 찾을 수 없습니다.');
  end if;
  if v_row.status = 'cancelled' then
    return jsonb_build_object('ok', true, 'code', null, 'message', '이미 취소한 알림입니다.', 'replay', true, 'order', null,
      'detail', jsonb_build_object('id', v_row.id, 'status', v_row.status));
  end if;
  if v_row.status not in ('pending', 'failed') then
    return public.participation_result('INVALID_TRANSITION', '이미 보낸 알림은 취소할 수 없습니다.');
  end if;
  update public.notification_outbox n
  set status = 'cancelled', cancelled_at = now(), cancelled_by = p_actor_id, cancel_reason = v_reason
  where n.id = p_id
  returning * into v_row;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', 'notification.cancel', 'notification', p_id::text, v_reason, jsonb_build_object('kind', v_row.kind));
  return jsonb_build_object('ok', true, 'code', null, 'message', '알림을 취소했습니다.', 'replay', false, 'order', null,
    'detail', jsonb_build_object('id', v_row.id, 'status', v_row.status));
end;
$$;

-- ---------------------------------------------------------------------
-- 권한
-- ---------------------------------------------------------------------
revoke all on function public.participation_no_truncate() from public, anon, authenticated, service_role;
revoke all on function public.notification_outbox_guard() from public, anon, authenticated, service_role;
revoke all on function public.notification_failures_guard() from public, anon, authenticated, service_role;
revoke all on function public.notification_record_failure(text, text, uuid, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.notification_enqueue(text, text, uuid, uuid, uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.orders_notify() from public, anon, authenticated, service_role;
revoke all on function public.campaigns_notify() from public, anon, authenticated, service_role;
revoke all on function public.notification_outbox_admin_list(uuid, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.notification_outbox_admin_cancel(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.notification_outbox_admin_list(uuid, text, integer) to service_role;
grant execute on function public.notification_outbox_admin_cancel(uuid, uuid, text) to service_role;
