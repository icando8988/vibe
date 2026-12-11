begin read only;
do $verify$
begin
  if (select count(*) from pg_class
      where oid in ('public.wba_posts'::regclass, 'public.wba_collected_materials'::regclass,
                    'public.wba_content_categories'::regclass) and relrowsecurity) <> 3 then
    raise exception '워드프레스 키트 확인 실패: 세 표의 행 보안이 필요합니다.';
  end if;
  if to_regclass('public.wba_member_platform_accounts') is not null or to_regclass('public.wba_integration_catalog') is not null then
    raise exception '워드프레스 키트 확인 실패: 별도 연결 표가 있습니다.';
  end if;
  if has_table_privilege('anon', 'public.wba_posts', 'SELECT')
     or has_table_privilege('authenticated', 'public.wba_posts', 'INSERT')
     or has_table_privilege('authenticated', 'public.wba_posts', 'UPDATE')
     or has_function_privilege('authenticated', 'public.wba_cleanup()', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.wba_cleanup()', 'EXECUTE') then
    raise exception '워드프레스 키트 확인 실패: 표 또는 함수 권한이 다릅니다.';
  end if;
  if not exists (select 1 from storage.buckets where id = 'wba-images' and name = 'wba-images'
    and public and file_size_limit = 10485760 and allowed_mime_types = array['image/jpeg','image/png','image/webp']) then
    raise exception '워드프레스 키트 확인 실패: 이미지 보관함 설정이 다릅니다.';
  end if;
end
$verify$;
commit;
