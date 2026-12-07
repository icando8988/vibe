-- 자료실 v2 적용 전 확인(읽기 전용, 아무것도 바꾸지 않는다). 결과는 한 줄이다.
-- 기대값: library_items·library_bucket 1, quota_now_mib 700, bucket_private true, media_rows 0, total_used_mb ≤ 100, ok_to_apply true.
-- 멈춤 조건(하나라도 맞으면 적용하지 말고 주인님께 여쭙는다):
--   * total_used_mb > 100: 프로젝트 전체 파일이 이미 100MB를 넘으면, 자료실 900MiB를 다 채울 때 무료 1GB를 넘을 수 있다.
--   * library_items·library_bucket이 1이 아님: v1이 적용되지 않았다.
--   * quota_now_mib가 700이 아님: 다른 수정본이 이미 상한을 바꿨다.
select (select count(*) from pg_class where oid = to_regclass('public.library_items')) as library_items,
       (select count(*) from storage.buckets where id = 'library-files') as library_bucket,
       (select not public from storage.buckets where id = 'library-files') as bucket_private,
       (select public.library_quota_bytes() / 1048576) as quota_now_mib,
       (select count(*) from public.library_items where ext in ('mp3', 'm4a', 'wav', 'mp4', 'mov', 'webm')) as media_rows,
       (select round(coalesce(sum((metadata->>'size')::bigint), 0) / 1048576.0, 1) from storage.objects) as total_used_mb,
       (select round(coalesce(sum((metadata->>'size')::bigint), 0) / 1048576.0, 1) from storage.objects where bucket_id = 'library-files') as library_used_mb,
       (select coalesce(sum((metadata->>'size')::bigint), 0) <= 104857600 from storage.objects) as ok_to_apply;
