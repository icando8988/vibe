begin;
-- 되돌리기 전에 Vercel 앱을 이전 버전으로 보내 새 키트 요청을 멈춘다.
-- 새 데이터가 한 건이라도 있으면 중단한다. 운영 자료를 이 파일로 삭제하지 않는다.
lock table public.wba_posts, public.wba_collected_materials, public.wba_content_categories in access exclusive mode;
lock table storage.objects in share row exclusive mode;
do $guard$
begin
  if to_regclass('public.publish_hub_kit_links') is not null then
    raise exception '워드프레스 키트 되돌리기 중단: 공통 원문(publish-hub-common-source)을 먼저 되돌려야 합니다.';
  end if;
  if exists (select 1 from public.wba_posts)
     or exists (select 1 from public.wba_collected_materials)
     or exists (select 1 from public.wba_content_categories)
     or exists (select 1 from storage.objects where bucket_id = 'wba-images') then
    raise exception '워드프레스 키트 되돌리기 중단: 원고, 글감, 분류 또는 이미지가 남아 있습니다.';
  end if;
end
$guard$;
drop function public.wba_cleanup();
drop function public.wba_edit_collected_materials(uuid, jsonb);
drop table public.wba_content_categories, public.wba_collected_materials, public.wba_posts;
-- 운영 storage의 직접 삭제 막기 트리거는 0행 삭제에도 걸리므로, 보관함이 있을 때만 지운다.
-- 막히면 전체가 취소되어 바뀌는 것이 없다: 대시보드 Storage에서 빈 wba-images를 지운 뒤 이 파일을 다시 실행한다.
do $bucket$
begin
  if exists (select 1 from storage.buckets where id = 'wba-images') then
    delete from storage.buckets where id = 'wba-images' and name = 'wba-images';
  end if;
end
$bucket$;
commit;
