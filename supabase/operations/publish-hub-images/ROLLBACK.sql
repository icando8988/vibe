-- 발행 허브 사진 보관함 되돌리기. 버킷 안에 사진이 하나라도 있으면 멈춘다(원문이 그 사진을 쓰고 있을 수 있음).
-- 그때는 Claude-master에 알린다. 비어 있을 때만 지운다.
-- PRECHECK의 storage_delete_guards가 0이 아니면 버킷 직접 삭제가 막힐 수 있다: 그때는 이 파일 대신 대시보드에서 지운다.
begin;
do $guard$
begin
  if exists (select 1 from storage.objects where bucket_id = 'publish-hub') then
    raise exception '사진 보관함 ROLLBACK 멈춤: publish-hub 안에 사진이 있습니다. Claude-master에 알리세요.' using errcode = 'check_violation';
  end if;
end;
$guard$;
delete from storage.buckets where id = 'publish-hub';
commit;
