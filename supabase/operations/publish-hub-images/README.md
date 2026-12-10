# 발행 허브 사진 보관함(publish-hub, 비공개)

허브 원문 사진을 한 번 올려 두고 플랫폼마다 가져다 쓰는 보관함이다. 주인님 승인 전에는 적용하지 않는다.
허브 DB(`../publish-hub/`)와는 따로 적용·되돌리기 한다. 순서는 상관없지만, 보통 허브 DB 다음에 적용한다.

| 파일 | 내용 |
|---|---|
| PRECHECK.sql | 읽기만, 한 줄. 처음: existing_bucket 0·existing_policies 0. 적용 뒤: existing_bucket 1·bucket_ok true. used_mb(전체 사용량), hub_objects(허브 사진 수) |
| APPLY.sql | 버킷 하나(비공개·10MB·jpeg/png/webp/gif). 같은 이름이 다른 설정으로 있거나 publish_hub_ 정책이 있으면 멈춤. 끝에 확인 한 줄 |
| ROLLBACK.sql | 사진이 하나라도 있으면 멈춤, 비어 있으면 버킷 삭제. 운영은 storage 직접 삭제 막기 트리거(PRECHECK의 storage_delete_guards가 0이 아님)에 걸려 멈추고 바뀌는 것이 없다: 그때는 PRECHECK의 hub_objects가 0이면 대시보드 Storage에서 빈 버킷을 지우고, 사진이 있으면 지우지 말고 Claude-master에 알린다(원문이 그 사진을 쓰고 있을 수 있음) |

- storage 정책은 만들지 않는다. 올리기는 서버가 만든 서명 업로드 주소(`prepareHubImageUpload`), 미리보기는 10분 서명 주소(`signHubImagePreviews`), 인스타·쓰레드 게시는 1시간 서명 주소, 워드프레스는 서버가 내려받아 올린다.
- 경로는 서버가 정한다: `hub/<무작위 32자>.<확장자>`. 화면에서 이름·경로를 받지 않는다.
- 용량: 무료 요금제 전체 1GB. 자료실 상한 200MB와 합쳐 used_mb가 700을 넘으면 적용 전에 주인님께 여쭙는다. 허브 사진 정리(안 쓰는 사진 지우기)는 아직 없다(화면 작업 뒤 일감).
- 적용 전에는 사진이 있는 허브 글은 "사진 주소 실패"로 보내기 전에 멈춘다(안전).
