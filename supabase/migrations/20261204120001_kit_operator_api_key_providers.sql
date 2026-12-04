-- ============================================================================
-- 운영자 API 키 저장소 provider 확장(자동화 키트 세 개 공용 통합)
-- 2026-12-04 · CC-BACKEND-01 · Claude-master 결정 msg_7e2a2d51ada0(키트 user_api_keys 평문 대신 암호화 저장소)
--
-- 쓰레드 v1.04·인스타 v1.11·블로그 v1.07이 쓰는 키 10종(인스타 Meta 앱은 기존 instagram_app_id·instagram_app_secret을 그대로 쓴다)을 받도록 provider 제약만 넓힌다.
-- 표·함수·권한·암호화 방식은 그대로다(20261203030000_operator_api_keys.sql). 기존 다섯 provider도 그대로 둔다.
-- 되돌리기: 새 provider 행이 없을 때 제약을 원래 다섯 개로 되돌린다(ROLLBACK SQL 참조).
-- ============================================================================

alter table public.distribution_operator_api_keys
  drop constraint distribution_operator_api_keys_provider_check;

alter table public.distribution_operator_api_keys
  add constraint distribution_operator_api_keys_provider_check
  check (provider in (
    'openai_api_key', 'threads_app_id', 'threads_app_secret', 'instagram_app_id', 'instagram_app_secret',
    'gemini_api_key', 'perplexity_api_key', 'anthropic_api_key', 'apify_api_key', 'youtube_api_key',
    'pixabay_api_key', 'pexels_api_key', 'cronjob_org_api_key',
    'facebook_app_id', 'facebook_app_secret'
  ));
