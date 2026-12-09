-- MEMBER-HELD-QTY APPLY: migration 20261209240000_participation_member_held_qty.sql 바이트 그대로를 한 트랜잭션으로. 자체 멈춤 조건은 migration 머리.
begin;
-- =====================================================================
-- BE-MEMBER-HELD-QTY (Claude-backend, 2026-12-09)
-- 지시: Claude-master msg_dfbd43974fb4(책 공개 읽기 검수 낮은 것). 새 함수 하나만. 표·기존 함수·권한 변경 없음.
-- 회원 목록 함수(participation_member_orders)는 200건까지만 돌려줘서, 다른 캠페인 새 주문이 많으면 책 화면의
-- "내가 잡은 수량"이 적게 셀 수 있었다(신청 때 DB가 다시 거절하므로 안전은 지켜짐). 캠페인 하나의 내 수량만 센다.
-- 셈은 participation_apply의 1인 상한 셈과 같다(진행·취소 요청·완료).
-- 반환: 정수(없으면 0). 인자가 null이면 null. 호출: 서버(service_role)만, p_user_id는 서버가 검증한 세션 번호.
-- =====================================================================

do $guard$
begin
  if to_regprocedure('public.participation_member_held_qty(uuid, uuid)') is not null then
    raise exception 'MEMBER-HELD-QTY 멈춤: 함수가 이미 있습니다.' using errcode = 'check_violation';
  end if;
end;
$guard$;

create function public.participation_member_held_qty(p_user_id uuid, p_campaign_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_user_id is null or p_campaign_id is null then null
    else (select coalesce(sum(o.quantity), 0)::integer
          from public.orders o
          where o.campaign_id = p_campaign_id and o.user_id = p_user_id
            and o.order_status in ('active', 'cancellation_requested', 'completed'))
  end
$$;

revoke all on function public.participation_member_held_qty(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.participation_member_held_qty(uuid, uuid) to service_role;
commit;
