-- 발행 허브 사진 보관함 운영 적용(주인님 승인 뒤에만). 순서: PRECHECK 확인 → 이 파일 → 끝의 확인 줄.
-- 버킷은 비공개(public=false). storage.objects 정책은 만들지 않는다: 올리기는 서버가 만든 서명 업로드 주소로,
-- 미리보기는 10분, 인스타·쓰레드 게시는 1시간 서명 주소로만. 그래서 로그인 회원·비로그인 모두 직접 접근 0.
-- 같은 이름 버킷이 다른 설정(공개·크기·형식)으로 이미 있으면 멈춘다(조용히 넘어가지 않음).
begin;
do $guard$
begin
  if to_regclass('storage.buckets') is null then
    raise exception '사진 보관함 멈춤: storage.buckets가 없습니다.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from storage.buckets b where b.id = 'publish-hub'
             and (b.public or b.file_size_limit is distinct from 10485760
                  or b.allowed_mime_types is distinct from array['image/jpeg', 'image/png', 'image/webp', 'image/gif']::text[])) then
    raise exception '사진 보관함 멈춤: publish-hub 버킷이 다른 설정으로 이미 있습니다. Claude-master에 알리세요.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'publish_hub_%') then
    raise exception '사진 보관함 멈춤: publish_hub_ 정책이 이미 있습니다(정책 없이 서명 주소만 쓰는 설계).' using errcode = 'check_violation';
  end if;
end;
$guard$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('publish-hub', 'publish-hub', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do nothing;
commit;

-- 확인(한 줄): bucket_private true, bucket_ok true, policies 0
select (select not public from storage.buckets where id = 'publish-hub') as bucket_private,
       (select file_size_limit = 10485760 and allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif']::text[]
          from storage.buckets where id = 'publish-hub') as bucket_ok,
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'publish_hub_%') as policies;
