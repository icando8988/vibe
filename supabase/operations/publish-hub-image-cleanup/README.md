# 허브 사진 정리(publish-hub-image-cleanup)

허브 사진 보관함(`publish-hub`)에 남는 사진을 매일 정리한다. migration `20261210130000_publish_hub_image_cleanup.sql` 하나와 이 준비물이다. 주인님 승인 전에는 적용하지 않는다.
허브 DB(`../publish-hub/`)와 사진 보관함(`../publish-hub-images/`)을 먼저 적용한 뒤에 넣는다.

| 파일 | 내용 |
|---|---|
| PRECHECK.sql | 읽기만, 한 줄. 처음: state before, ok_to_apply true. 적용 뒤: state after, new_objects 11, client_exec 0, service_exec 6, applied_ok true |
| APPLY.sql | migration 바이트 그대로. 허브 표가 없거나, 이미 적용됐거나, 저장 함수 지문이 운영 판과 다르면 멈춤 |
| ROLLBACK.sql | 적용된 상태가 아니면 멈춤. 새 표·함수 10개를 지우고 저장 함수 두 개를 운영 판으로 되돌림. 감사 기록과 보관함 사진은 그대로 |

- 지우는 사진: 어느 원문(보관 포함)·어느 미리보기(모든 상태)에서도 안 쓰고, 올린 지 7일 지난 `hub/` 사진만. 쓰는 사진은 지울 길이 없다.
- 기본 모드는 count(후보 수만 기록, 지우지 않음). delete는 관리자 설정 함수(`publish_hub_set_image_cleanup_mode`)로만 바꾼다. 2주 count를 본 뒤 주인님께 따로 여쭙는다.
- 정리는 자료실 매일 정리 cron(`/api/admin/library/cron/purge`, 19:00 UTC) 안의 둘째 단계다. 새 cron은 없다. 한 단계가 실패해도 다른 단계는 돈다.
- 파일은 Storage API로 100개씩, 하루 500개까지 지운다(SQL로 storage를 지우지 않음). 지우기 직전에 다시 확인한다.
- 실행마다 `audit_events`에 한 줄(action `publish_hub.images_cleanup`, 숫자만)을 남긴다.
- 지문: 저장 함수 본문 md5(CR 뺌). 운영 판 item 6a2e64aa0a2c7768b6698a62ae6a2e1a, target 152dfc8449e6aec4e855363a80d7a29d → 새 판 item 865d97c8df25cd47ac4f748240b1cdb9, target d4907cad39c230b71c8b5325a2e3423d.
