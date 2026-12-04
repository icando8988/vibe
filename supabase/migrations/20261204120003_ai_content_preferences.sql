-- ============================================================================
-- 글 생성 AI 3사 선택 저장(공급자·공급자별 모델·이미지 모델)
-- 2026-12-04 · CC-BACKEND-01 · Claude-IT12master 승인 계약 BE-AI-CONTENT-PROVIDERS-PLAN-20261204-CC-BACKEND-01.md
--
-- 운영자 한 명 기준 설정 다섯 칸. 값은 모델 이름·공급자 이름뿐(비밀값 없음). 어떤 모델이 허용되는지는 앱이 목록으로 판정하고,
-- DB는 칸 이름·값 모양만 막는다. 표 직접 접근은 모두 막고 service_role 전용 security definer 함수로만(관리자 확인 포함).
-- 저장은 audit_events에 칸 이름과 값만 남긴다(모델 이름은 비밀이 아님).
-- 되돌리기: drop function 두 개, drop table public.distribution_ai_preferences.
-- ============================================================================

create table public.distribution_ai_preferences (
  pref_key text primary key
    check (pref_key in ('content_provider', 'model_openai', 'model_anthropic', 'model_gemini', 'image_model')),
  pref_value text not null
    check (pref_value ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$'),
  updated_by uuid not null references auth.users (id),
  updated_at timestamptz not null default now(),
  constraint distribution_ai_preferences_provider_value
    check (pref_key <> 'content_provider' or pref_value in ('openai', 'anthropic', 'gemini'))
);

alter table public.distribution_ai_preferences enable row level security;
revoke all on table public.distribution_ai_preferences from public, anon, authenticated, service_role;

create or replace function public.distribution_save_ai_preference(p_actor_id uuid, p_key text, p_value text)
returns table (pref_key text, pref_value text, updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_actor_id);

  insert into public.distribution_ai_preferences as p (pref_key, pref_value, updated_by)
  values (p_key, p_value, p_actor_id)
  on conflict on constraint distribution_ai_preferences_pkey do update
    set pref_value = excluded.pref_value,
        updated_by = excluded.updated_by,
        updated_at = now();

  insert into public.audit_events (actor_id, actor_kind, action, target_type, target_id, detail)
  values (p_actor_id, 'admin', 'ai_preference.save', 'ai_preference', p_key, jsonb_build_object('value', p_value));

  return query
    select p.pref_key, p.pref_value, p.updated_at
    from public.distribution_ai_preferences p
    where p.pref_key = p_key;
end;
$$;

create or replace function public.distribution_list_ai_preferences(p_actor_id uuid)
returns table (pref_key text, pref_value text, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.distribution_assert_admin_actor(p_actor_id);
  return query
    select p.pref_key, p.pref_value, p.updated_at
    from public.distribution_ai_preferences p
    order by p.pref_key;
end;
$$;

revoke all on function public.distribution_save_ai_preference(uuid, text, text) from public, anon, authenticated;
revoke all on function public.distribution_list_ai_preferences(uuid) from public, anon, authenticated;
grant execute on function public.distribution_save_ai_preference(uuid, text, text) to service_role;
grant execute on function public.distribution_list_ai_preferences(uuid) to service_role;
