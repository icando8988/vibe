-- =====================================================================
-- F05 운영 알림 발송기 준비(Claude-back, 2026-12-12, BE-NOTIFICATION-SENDER)
-- 근거: Codex-master msg_17b8e5acc659(Resend 발송 연동, 인증 도메인 send.wonderfulodyssey.com, 모의 전송으로만 검증).
-- 20261209160000(대기열)·20261209180000(관리자 다시 보내기) 다음에 적용.
--
-- 하는 일
--  1) public.notification_outbox에 발송 칸 여섯: claim_token·claimed_at(가져간 표시, 5분 점유), next_attempt_at(다음 시도 시각),
--     provider_message_id(제공자 메시지 번호), send_generation·first_sent_at(중복 방지 키 세대와 그 세대를 처음 보낸 시각). 보호 트리거(지우기·내용 바꾸기·끝난 알림 바꾸기 금지)는 그대로 걸린다.
--  2) private.notification_recipients(audience, 회원 번호): 보낼 때의 주소만 찾는다(대기열에 주소를 남기지 않음).
--     회원 = 그 회원의 확인된 메일 하나. 관리자 = 승인된 admin 역할의 확인된 메일 전부(겹침 없이).
--  3) public.notification_sender_claim(개수): 보낼 차례(pending, 점유 없음 또는 5분 지남, 다음 시도 시각 지남)를 seq 순으로
--     가져가며 점유 표시를 남긴다(for update skip locked — 동시에 돌아도 같은 줄을 두 번 가져가지 않음).
--  4) public.notification_sender_complete(id, 점유 표시, 결과, 제공자 번호, 오류 코드): 점유한 실행만 기록할 수 있다.
--       sent    → status sent·sent_at·attempts+1·provider_message_id
--       retry   → attempts+1·last_error, 이번 묶음의 세 번째 실패면 failed, 아니면 pending + 1분·5분 뒤 다시
--       fail    → attempts+1·last_error·failed(받는 사람 없음·제공자가 거절한 요청처럼 다시 해도 안 되는 것)
--       release → 아무것도 세지 않고 점유만 푼다(발송 설정 문제처럼 그 알림 탓이 아닌 것)
--     관리자 다시 보내기(failed → pending)는 새 묶음 세 번을 준다(attempts는 계속 쌓임, 3의 배수에서 멈춤).
--  5) 중복 방지(R2, Codex-master msg_e1c1a3219341): 앱은 받는 사람마다 따로 보내고 Idempotency-Key = notification/{id}/g{send_generation}/{주소 해시}.
--     키는 시도 횟수와 무관하다 → 응답 유실(시간 초과·연결 끊김·응답 번호 없음) 뒤 자동 재시도, 기록 전 실행 중단, 관리자 다시 보내기
--     모두 같은 키·같은 내용으로 나가 제공자가 이미 받은 요청이면 다시 보내지 않는다.
--     first_sent_at = 이 세대로 처음 보낸 시각(retry·sent 때 채움). 23시간(제공자 키 보관 24시간보다 짧게) 지나도록 끝나지 않으면
--     가져가기 때 failed(IDEMPOTENCY_EXPIRED)로 멈추고 send_generation을 올린다 → 관리자가 확인 뒤 다시 보내면 새 키로 의도적 재발송.
--  6) R3(msg_49b252c27a07): 첫 외부 요청 전에 notification_sender_mark_attempt로 first_sent_at을 먼저 확정(실패하면 보내지 않음) →
--     첫 요청 직후 실행이 죽어도 시각이 남아 23시간 뒤 재개 때 만료 검사에 걸린다. 요청 없이 점유만 푼 줄(release)은 first_sent_at이 비어 구분된다.
--     만료된 줄은 resend_hold_at으로 묶여 일반 다시 보내기로도 나가지 않고, 관리자 확인 함수(받음 확인 → 취소 / 받지 못함 확인 문구 → 새 세대로 다시)만 푼다.
--  권한: 공개 함수는 모두 service_role만(예약 실행 경로가 CRON_SECRET 확인 뒤 부름), 보조 함수는 아무 역할도 못 씀.
--  실제 발송 스위치는 앱 환경 변수 NOTIFICATION_SENDING=on(기본 꺼짐)과 실거래 스위치 — 이 파일은 켜지 않는다.
--
--  7) R4(msg_aae16c4a0996): 일반 다시 보내기·취소가 보류 건을 잠금 안에서 거절, 일반 목록 행·개수에 보류 칸(아래 R4 절).
--
-- 되돌리기(대기열의 발송 기록 칸 값은 사라짐, 이미 sent인 줄은 sent 그대로):
-- 먼저 20261209160000의 notification_outbox_admin_list·_cancel, 20261209180000의 notification_outbox_admin_retry 정의를 다시 실행(보류 칸 참조 제거),
-- drop function public.notification_outbox_admin_resolve_hold(uuid, uuid, text, text, text);
-- drop function public.notification_outbox_admin_resend_holds(uuid);
-- drop function public.notification_sender_mark_attempt(uuid, uuid);
-- drop function public.notification_sender_complete(uuid, uuid, text, text, text);
-- drop function public.notification_sender_claim(integer);
-- drop function private.notification_recipients(text, uuid);
-- drop index public.notification_outbox_sendable;
-- alter table public.notification_outbox drop column resend_hold_first_sent_at, drop column resend_hold_at,
--   drop column first_sent_at, drop column send_generation, drop column provider_message_id,
--   drop column next_attempt_at, drop column claimed_at, drop column claim_token;
-- =====================================================================

alter table public.notification_outbox
  add column claim_token uuid,
  add column claimed_at timestamptz,
  add column next_attempt_at timestamptz,
  add column provider_message_id text check (provider_message_id is null or char_length(provider_message_id) between 1 and 200),
  add column send_generation integer not null default 0 check (send_generation >= 0),
  add column first_sent_at timestamptz,
  add column resend_hold_at timestamptz,             -- R3: 키 만료로 멈춘 시각(관리자 확인 전에는 어떤 경로로도 보내지 않음)
  add column resend_hold_first_sent_at timestamptz;  -- R3: 멈춘 세대를 처음 보낸 시각(관리자 확인용)

create index notification_outbox_sendable on public.notification_outbox (seq) where status = 'pending';

-- ---------------------------------------------------------------------
-- 받는 사람(보낼 때 찾음). 돌려주는 것: 메일 주소 jsonb 배열(없으면 []).
-- ---------------------------------------------------------------------
create or replace function private.notification_recipients(p_audience text, p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return (select coalesce(jsonb_agg(x.email order by x.email), '[]'::jsonb)
    from (
      select distinct lower(u.email) as email
        from auth.users u
       where p_audience = 'member' and u.id = p_user
         and u.email is not null and u.email_confirmed_at is not null
      union
      select distinct lower(u.email)
        from public.role_assignments ra
        join public.profiles p on p.id = ra.user_id
        join auth.users u on u.id = ra.user_id
       where p_audience = 'admins' and ra.role = 'admin' and p.approval_status = 'approved'
         and u.email is not null and u.email_confirmed_at is not null
    ) x);
end;
$$;

-- ---------------------------------------------------------------------
-- 보낼 차례 가져가기
-- ---------------------------------------------------------------------
create or replace function public.notification_sender_claim(p_limit integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_lease constant interval := interval '5 minutes';
  c_key_life constant interval := interval '23 hours';  -- 제공자(Resend) 중복 방지 키 보관 24시간보다 짧게
  v_token uuid := gen_random_uuid();
  v_out jsonb;
begin
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'INVALID' using errcode = '22023';
  end if;
  -- 처음 보낸 지 23시간이 지나도록 끝나지 않은 알림: 같은 키가 곧 만료돼 다시 보내면 중복될 수 있으므로 자동으로 보내지 않는다.
  -- failed(IDEMPOTENCY_EXPIRED)로 멈추고 세대를 올린다. 관리자가 실제 도착 여부를 확인하고 다시 보내기를 누르면 새 세대 키로 나간다.
  update public.notification_outbox n
     set status = 'failed', last_error = 'IDEMPOTENCY_EXPIRED', send_generation = n.send_generation + 1,
         resend_hold_at = now(), resend_hold_first_sent_at = n.first_sent_at,
         first_sent_at = null, claim_token = null, claimed_at = null, next_attempt_at = null
   where n.status = 'pending' and n.resend_hold_at is null and n.first_sent_at is not null and n.first_sent_at < now() - c_key_life
     and (n.claimed_at is null or n.claimed_at < now() - c_lease);
  with picked as (
    select n.id
      from public.notification_outbox n
     where n.status = 'pending'
       and n.resend_hold_at is null  -- 일반 다시 보내기로 pending이 돼도 관리자 확인 전에는 안 가져감
       and (n.claimed_at is null or n.claimed_at < now() - c_lease)
       and (n.next_attempt_at is null or n.next_attempt_at <= now())
     order by n.seq
     limit p_limit
     for update skip locked
  ), upd as (
    update public.notification_outbox n
       set claim_token = v_token, claimed_at = now()
      from picked
     where n.id = picked.id
    returning n.id, n.seq, n.kind, n.audience, n.recipient_user_id, n.order_id, n.campaign_id, n.payload, n.attempts, n.send_generation
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id, 'kind', u.kind, 'audience', u.audience, 'order_id', u.order_id, 'campaign_id', u.campaign_id,
           'payload', u.payload, 'attempts', u.attempts, 'send_generation', u.send_generation, 'claim_token', v_token,
           'recipients', private.notification_recipients(u.audience, u.recipient_user_id)
         ) order by u.seq), '[]'::jsonb)
    into v_out
    from upd u;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------------
-- 결과 기록. 돌려주는 것: {ok, status, attempts} 또는 {ok:false, code:'LEASE_LOST'}(점유를 잃음·이미 끝남).
-- p_error는 짧은 오류 코드만(받는 사람 주소·응답 본문 원문 금지), 1~100자 [A-Za-z0-9_.:-].
-- ---------------------------------------------------------------------
create or replace function public.notification_sender_complete(
  p_id uuid, p_claim_token uuid, p_result text, p_provider_message_id text, p_error text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_batch constant integer := 3;
  v_row public.notification_outbox%rowtype;
begin
  if p_id is null or p_claim_token is null or p_result is null or p_result not in ('sent', 'retry', 'fail', 'release')
     or (p_result = 'sent' and (p_provider_message_id is null or char_length(p_provider_message_id) not between 1 and 200))
     or (p_result in ('retry', 'fail') and (p_error is null or p_error !~ '^[A-Za-z0-9_.:-]{1,100}$')) then
    raise exception 'INVALID' using errcode = '22023';
  end if;

  select * into v_row from public.notification_outbox n where n.id = p_id for update;
  if not found or v_row.status <> 'pending' or v_row.claim_token is distinct from p_claim_token then
    return jsonb_build_object('ok', false, 'code', 'LEASE_LOST');
  end if;

  if p_result = 'sent' then
    update public.notification_outbox n
       set status = 'sent', sent_at = now(), attempts = n.attempts + 1, last_error = null,
           provider_message_id = p_provider_message_id, claim_token = null, claimed_at = null, next_attempt_at = null,
           first_sent_at = coalesce(n.first_sent_at, now())
     where n.id = p_id returning * into v_row;
  elsif p_result = 'release' then
    update public.notification_outbox n set claim_token = null, claimed_at = null
     where n.id = p_id returning * into v_row;
  elsif p_result = 'fail' or (v_row.attempts + 1) % c_batch = 0 then
    update public.notification_outbox n
       set status = 'failed', attempts = n.attempts + 1, last_error = p_error,
           claim_token = null, claimed_at = null, next_attempt_at = null,
           first_sent_at = case when p_result = 'retry' then coalesce(n.first_sent_at, now()) else n.first_sent_at end
     where n.id = p_id returning * into v_row;
  else
    update public.notification_outbox n
       set attempts = n.attempts + 1, last_error = p_error, claim_token = null, claimed_at = null,
           next_attempt_at = now() + case when (n.attempts + 1) % c_batch = 1 then interval '1 minute' else interval '5 minutes' end,
           first_sent_at = coalesce(n.first_sent_at, now())
     where n.id = p_id returning * into v_row;
  end if;
  return jsonb_build_object('ok', true, 'status', v_row.status, 'attempts', v_row.attempts);
end;
$$;

-- ---------------------------------------------------------------------
-- R3: 첫 외부 요청 전에 이 세대의 처음 보낸 시각을 확정(Codex-master msg_49b252c27a07).
-- 앱은 알림마다 전송 직전에 부르고, ok가 아니면(점유를 잃음·이미 끝남·키 만료) 보내지 않는다. 기록 자체가 실패해도 보내지 않는다.
-- 이미 시각이 있으면 그대로(첫 시각 유지). 23시간 지났으면 그 자리에서 만료 처리(가져가기와 같은 규칙)하고 IDEMPOTENCY_EXPIRED.
-- 돌려주는 것: {ok:true, first_sent_at} / {ok:false, code:'LEASE_LOST'|'IDEMPOTENCY_EXPIRED'}
-- ---------------------------------------------------------------------
create or replace function public.notification_sender_mark_attempt(p_id uuid, p_claim_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_key_life constant interval := interval '23 hours';
  v_row public.notification_outbox%rowtype;
begin
  if p_id is null or p_claim_token is null then
    raise exception 'INVALID' using errcode = '22023';
  end if;
  select * into v_row from public.notification_outbox n where n.id = p_id for update;
  if not found or v_row.status <> 'pending' or v_row.claim_token is distinct from p_claim_token or v_row.resend_hold_at is not null then
    return jsonb_build_object('ok', false, 'code', 'LEASE_LOST');
  end if;
  if v_row.first_sent_at is not null and v_row.first_sent_at < now() - c_key_life then
    update public.notification_outbox n
       set status = 'failed', last_error = 'IDEMPOTENCY_EXPIRED', send_generation = n.send_generation + 1,
           resend_hold_at = now(), resend_hold_first_sent_at = n.first_sent_at,
           first_sent_at = null, claim_token = null, claimed_at = null, next_attempt_at = null
     where n.id = p_id;
    return jsonb_build_object('ok', false, 'code', 'IDEMPOTENCY_EXPIRED');
  end if;
  update public.notification_outbox n set first_sent_at = coalesce(n.first_sent_at, now())
   where n.id = p_id returning * into v_row;
  return jsonb_build_object('ok', true, 'first_sent_at', v_row.first_sent_at);
end;
$$;

-- ---------------------------------------------------------------------
-- R3: 키 만료로 멈춘 알림의 관리자 확인 경로(실수로 다시 보내지 않게).
--  * 일반 다시 보내기(notification_outbox_admin_retry)로 pending이 돼도 resend_hold_at이 있으면 발송기가 가져가지 않는다.
--  * notification_outbox_admin_resend_holds(관리자): 멈춘 알림 목록(종류·주문·캠페인·시도 수·멈춘 세대를 처음 보낸 시각·멈춘 시각).
--  * notification_outbox_admin_resolve_hold(관리자, 알림, 결정, 사유, 확인 문구):
--      'delivered' → 받은 것을 확인함: cancelled(사유에 '도착 확인' 표시) — 다시 보내지 않음.
--      'resend'    → 받지 못한 것을 확인함: 확인 문구가 정확히 'NOT_DELIVERED_CHECKED'여야 함 → 보류 해제·pending, 새 세대 키로 나감.
--    둘 다 사유 1~500자, 감사 기록(notification.hold_delivered / notification.hold_resend). service_role 전용(서버가 승인 관리자 확인 뒤 부름).
-- ---------------------------------------------------------------------
create or replace function public.notification_outbox_admin_resend_holds(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.participation_actor_is_admin(p_actor_id) then
    return public.participation_result('FORBIDDEN', '승인된 관리자만 처리할 수 있습니다.');
  end if;
  return jsonb_build_object('ok', true, 'code', null, 'message', '', 'replay', false, 'order', null,
    'detail', jsonb_build_object('items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id, 'kind', n.kind, 'audience', n.audience, 'order_id', n.order_id, 'campaign_id', n.campaign_id,
        'status', n.status, 'attempts', n.attempts, 'last_error', n.last_error,
        'first_sent_at', n.resend_hold_first_sent_at, 'hold_at', n.resend_hold_at, 'created_at', n.created_at
      ) order by n.seq)
      from public.notification_outbox n
      where n.resend_hold_at is not null and n.status in ('failed', 'pending')), '[]'::jsonb)));
end;
$$;

create or replace function public.notification_outbox_admin_resolve_hold(
  p_actor_id uuid, p_id uuid, p_decision text, p_reason text, p_ack text)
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
  if p_id is null or p_decision is null or p_decision not in ('delivered', 'resend') or v_reason is null or char_length(v_reason) > 500 then
    return public.participation_result('INVALID_INPUT', '알림 번호, 결정(받음 확인·다시 보내기), 사유(1~500자)가 필요합니다.');
  end if;
  if p_decision = 'resend' and p_ack is distinct from 'NOT_DELIVERED_CHECKED' then
    return public.participation_result('INVALID_INPUT', '받는 사람이 메일을 받지 못한 것을 확인했다는 표시가 필요합니다.');
  end if;
  select * into v_row from public.notification_outbox n where n.id = p_id for update;
  if not found or v_row.resend_hold_at is null or v_row.status not in ('failed', 'pending') then
    return public.participation_result('INVALID_TRANSITION', '확인을 기다리는 알림이 아닙니다.');
  end if;
  if p_decision = 'delivered' then
    update public.notification_outbox n
       set status = 'cancelled', cancelled_at = now(), cancelled_by = p_actor_id, cancel_reason = left('도착 확인: ' || v_reason, 500),
           resend_hold_at = null, claim_token = null, claimed_at = null
     where n.id = p_id returning * into v_row;
  else
    update public.notification_outbox n
       set status = 'pending', resend_hold_at = null, claim_token = null, claimed_at = null, next_attempt_at = null
     where n.id = p_id returning * into v_row;
  end if;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, reason, detail)
  values (p_actor_id, 'admin', case p_decision when 'delivered' then 'notification.hold_delivered' else 'notification.hold_resend' end,
          'notification', p_id::text, v_reason,
          jsonb_build_object('kind', v_row.kind, 'attempts', v_row.attempts, 'send_generation', v_row.send_generation,
                             'held_first_sent_at', v_row.resend_hold_first_sent_at));
  return jsonb_build_object('ok', true, 'code', null,
    'message', case p_decision when 'delivered' then '받은 것으로 확인해 다시 보내지 않습니다.' else '새로 보낼 차례로 되돌렸습니다.' end,
    'replay', false, 'order', null, 'detail', jsonb_build_object('id', v_row.id, 'status', v_row.status, 'send_generation', v_row.send_generation));
end;
$$;

-- ---------------------------------------------------------------------
-- R4(Codex-master msg_aae16c4a0996, Codex-test msg_e00dc87850b1): 보류 건은 일반 동작에서 DB가 막는다.
--  * 일반 다시 보내기·취소는 잠금(for update) 안에서 resend_hold_at을 보고 거절(INVALID_TRANSITION, detail.resend_hold = true).
--    다시 보내기는 "이미 보낼 차례" 되풀이 응답보다 먼저 검사 → 보류 pending에 성공 응답이 나가지 않는다. 상태·시도·감사 기록은 바뀌지 않는다.
--    보류 해제는 notification_outbox_admin_resolve_hold만(받음 확인 → 취소 / 받지 못함 확인 → 새 세대).
--  * 일반 목록 각 행에 서버가 판정한 보류 칸 resend_hold_at·resend_hold_first_sent_at(null이면 보류 아님), counts.resend_hold 추가.
--  나머지 동작은 20261209160000·20261209180000 정의와 같다(되돌리면 그 파일의 두 함수 정의를 다시 실행).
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
          'cancelled_at', n.cancelled_at, 'cancel_reason', n.cancel_reason,
          'resend_hold_at', n.resend_hold_at, 'resend_hold_first_sent_at', n.resend_hold_first_sent_at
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
          'cancelled', count(*) filter (where x.status = 'cancelled'),
          'resend_hold', count(*) filter (where x.resend_hold_at is not null and x.status in ('failed', 'pending')))
        from public.notification_outbox x
      ),
      'sending_enabled', false,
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
  if v_row.resend_hold_at is not null then
    return public.participation_result('INVALID_TRANSITION', '전송 확인이 필요한 알림입니다. 전송 확인 필요 목록에서 처리해 주세요.',
      null, false, jsonb_build_object('id', v_row.id, 'status', v_row.status, 'resend_hold', true));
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
  if v_row.resend_hold_at is not null then
    return public.participation_result('INVALID_TRANSITION', '전송 확인이 필요한 알림입니다. 전송 확인 필요 목록에서 처리해 주세요.',
      null, false, jsonb_build_object('id', v_row.id, 'status', v_row.status, 'resend_hold', true));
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

revoke all on function public.notification_outbox_admin_list(uuid, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.notification_outbox_admin_cancel(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.notification_outbox_admin_retry(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.notification_outbox_admin_list(uuid, text, integer) to service_role;
grant execute on function public.notification_outbox_admin_cancel(uuid, uuid, text) to service_role;
grant execute on function public.notification_outbox_admin_retry(uuid, uuid, text) to service_role;
revoke all on function public.notification_sender_mark_attempt(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.notification_outbox_admin_resend_holds(uuid) from public, anon, authenticated, service_role;
revoke all on function public.notification_outbox_admin_resolve_hold(uuid, uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.notification_sender_mark_attempt(uuid, uuid) to service_role;
grant execute on function public.notification_outbox_admin_resend_holds(uuid) to service_role;
grant execute on function public.notification_outbox_admin_resolve_hold(uuid, uuid, text, text, text) to service_role;
revoke all on function private.notification_recipients(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.notification_sender_claim(integer) from public, anon, authenticated, service_role;
revoke all on function public.notification_sender_complete(uuid, uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.notification_sender_claim(integer) to service_role;
grant execute on function public.notification_sender_complete(uuid, uuid, text, text, text) to service_role;
