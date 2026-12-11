begin read only;
-- 워드프레스 키트 신규 적용 확인. 허브 연결과 기존 키 저장소를 쓴다.
do $guard$
begin
  if to_regclass('public.distribution_operator_api_keys') is null
     or to_regclass('public.publish_hub_settings') is null
     or to_regprocedure('public.publish_hub_live_gate(text)') is null then
    raise exception '워드프레스 키트 적용 중단: 발행 허브와 키 저장소가 필요합니다.';
  end if;
  if to_regclass('public.wba_posts') is not null
     or to_regclass('public.wba_collected_materials') is not null
     or to_regclass('public.wba_content_categories') is not null
     or to_regclass('public.wba_member_platform_accounts') is not null
     or to_regclass('public.wba_integration_catalog') is not null
     or to_regprocedure('public.wba_edit_collected_materials(uuid,jsonb)') is not null
     or to_regprocedure('public.wba_cleanup()') is not null then
    raise exception '워드프레스 키트 적용 중단: 키트 표 또는 함수가 이미 있습니다.';
  end if;
end
$guard$;

do $storage$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception '워드프레스 키트 적용 중단: 이미지 보관함 서비스를 확인해 주세요.';
  end if;
  if exists (select 1 from storage.buckets where id = 'wba-images') then
    raise exception '워드프레스 키트 적용 중단: wba-images 보관함이 이미 있습니다.';
  end if;
end
$storage$;
commit;
