-- 관리자 단건 인계 준비. 기존 배치의 전역 임대 정리와 분리한다.
create or replace function public.publish_hub_claim_tistory_handoff(
  p_actor_id uuid,
  p_item_id uuid,
  p_target_id uuid,
  p_expected_version integer,
  p_worker text,
  p_lease_seconds integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_item public.publish_hub_items%rowtype;
  v_target public.publish_hub_targets%rowtype;
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  perform public.distribution_assert_worker_ref(p_worker);
  if p_lease_seconds is null or p_lease_seconds not between 30 and 600 then
    raise exception 'lease seconds must be 30..600' using errcode = 'invalid_parameter_value';
  end if;

  -- 원문 수정·대기 등록과 같은 순서로 잠근다.
  select * into v_item from public.publish_hub_items where id = p_item_id for update;
  if not found or v_item.created_by is distinct from p_actor_id then
    return public.publish_hub_fail('NOT_FOUND', '본인이 만든 원문을 찾을 수 없습니다.');
  end if;
  if v_item.archived_at is not null then
    return public.publish_hub_fail('INVALID_TRANSITION', '보관한 원문입니다.');
  end if;
  select * into v_target from public.publish_hub_targets
   where id = p_target_id and item_id = p_item_id and platform = 'tistory' for update;
  if not found then
    return public.publish_hub_fail('NOT_FOUND', '원문의 티스토리 줄을 찾을 수 없습니다.');
  end if;
  if v_target.version is distinct from p_expected_version then
    return public.publish_hub_fail('CONFLICT', '다른 곳에서 먼저 바뀌었습니다.');
  end if;
  if v_target.scheduled_at is not null or v_target.status <> 'queued'
     or v_target.final_attempts > v_target.resend_approvals then
    return public.publish_hub_fail('INVALID_TRANSITION', '예약 없이 대기 중인 글만 인계할 수 있습니다.');
  end if;

  perform 1 from public.distribution_runtime_controls
   where scope in ('global', 'tistory') order by scope for share;
  if not public.publish_hub_live_gate('tistory') then
    return public.publish_hub_fail('SWITCH_OFF', '게시 스위치가 꺼져 있습니다.');
  end if;

  update public.publish_hub_targets
     set status = 'publishing', lease_owner = p_worker,
         lease_until = now() + make_interval(secs => p_lease_seconds),
         version = version + 1, updated_at = now()
   where id = v_target.id returning * into v_target;
  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'publish_hub.prepare_tistory_handoff', 'publish_hub_target', v_target.id::text,
          jsonb_build_object('item_id', v_item.id));
  return jsonb_build_object('ok', true, 'target', public.publish_hub_target_json(v_target),
                            'item', public.publish_hub_item_json(v_item));
end;
$$;

revoke all on function public.publish_hub_claim_tistory_handoff(uuid, uuid, uuid, integer, text, integer)
  from public, anon, authenticated;
grant execute on function public.publish_hub_claim_tistory_handoff(uuid, uuid, uuid, integer, text, integer)
  to service_role;
