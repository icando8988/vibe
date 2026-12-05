-- ============================================================================
-- 인스타 통합 로그인(Meta "API setup with Unified login") 지원 — 2026-12-05 · CC-BACKEND-01
-- 배정: Claude-IT12master msg_5824e70a3cbd(주인님 결정: Facebook 로그인 방식과 통합 로그인 방식 두 가지 사용).
--
-- 1. insta_accounts.auth_method 제약에 'unified_login'을 더한다(기존 facebook_login·instagram_login 그대로).
-- 2. 운영자 API 키 저장소 provider 제약에 'instagram_unified_config_id'(통합 로그인 구성 ID, 비밀값 아님)를 더한다.
-- 표·함수·권한·암호화·RLS는 그대로다. 기존 행은 바뀌지 않는다(제약을 넓히기만 함).
-- 되돌리기: unified_login 행·instagram_unified_config_id 행이 없을 때 제약을 원래 목록으로(운영 ROLLBACK SQL 참조).
-- ============================================================================

alter table public.insta_accounts
  drop constraint insta_accounts_auth_method_check;

alter table public.insta_accounts
  add constraint insta_accounts_auth_method_check
  check (auth_method = any (array['facebook_login','instagram_login','unified_login']::text[]));

alter table public.distribution_operator_api_keys
  drop constraint distribution_operator_api_keys_provider_check;

alter table public.distribution_operator_api_keys
  add constraint distribution_operator_api_keys_provider_check
  check (provider in (
    'openai_api_key', 'threads_app_id', 'threads_app_secret', 'instagram_app_id', 'instagram_app_secret',
    'gemini_api_key', 'perplexity_api_key', 'anthropic_api_key', 'apify_api_key', 'youtube_api_key',
    'pixabay_api_key', 'pexels_api_key', 'cronjob_org_api_key',
    'facebook_app_id', 'facebook_app_secret',
    'instagram_unified_config_id'
  ));
