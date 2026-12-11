# 허브 사진 정리 안전장치(publish-hub-image-cleanup-guards)

사진 정리(`../publish-hub-image-cleanup/`)의 지우기(delete) 모드를 켜기 전에 필요한 보완 3건이다. 사진 정리를 먼저 적용한 뒤에만 넣는다. 주인님 승인 전에는 적용하지 않는다. 지우기 모드는 이 준비물과 상관없이 꺼진 채(count) 둔다.

| 파일 | 내용 |
|---|---|
| PRECHECK.sql | 읽기만, 한 줄. 처음: state before, ok_to_apply true. 적용 뒤: state after, new_objects 4, client_exec 0, applied_ok true |
| APPLY.sql | migration 바이트 그대로. 사진 정리가 없거나, 이미 적용됐거나, 두 함수 본문이 예상과 다르면 멈춤 |
| ROLLBACK.sql | 적용된 상태가 아니거나 공통 원문(`../publish-hub-common-source/`)이 남아 있으면 멈춤. 두 함수를 사진 정리 판으로 되돌리고 새 표 2, 함수 2를 지움 |

1. 하루 총량(R2): 날짜별 몫 표 `publish_hub_image_cleanup_quota`. 다시 확인(still_unused)이 배타 잠금과 행 잠금 아래에서 남은 몫만큼만 경로를 돌려주고 먼저 예약한다. 예약은 지우기가 실패해도 돌려주지 않아, 겹친 실행·실패·다시 시도에도 하루(UTC) 합이 500을 넘지 않는다. `publish_hub_image_cleanup_used_today()`는 오늘 예약 수(서버 참고값). 몫 행은 8일 지나면 지움.
2. 다시 확인과 지우기 사이 틈: 다시 확인이 배타 권고 잠금(4242, 1)을 잡고 고른 경로를 `publish_hub_image_deleting`에 표시한다(하루 지나면 지움). 저장 확인은 같은 잠금을 공유로 잡고, 표시된 경로는 없는 사진으로 보고 거절한다.
3. 세기 모드 전체 수: `publish_hub_image_cleanup_totals(초)`가 상한 없이 후보 수와 크기를 센다.
- 순서: 적용은 사진 정리 APPLY 다음에 이것. 되돌릴 때는 이 ROLLBACK을 먼저, 사진 정리 ROLLBACK은 그 뒤에.
- 되돌리기 순서: **권장**은 앱 → 4 블로그 사진·인계 → 3 공통 원문 → 2 사진 정리 안전장치 → 1 워드프레스 키트.
  SQL이 **강제**하는 조건은 셋이다. 티스토리 확장(20261211170000, 4 다음에 migration으로 넣음)이 남아 있으면 4 ROLLBACK이 멈추고, 4가 남아 있으면 3 ROLLBACK이 멈추고, 3이 남아 있으면 2·1 ROLLBACK이 멈춘다(멈추면 바뀌는 것 없음).
  3을 되돌린 뒤 1과 2는 서로 독립이라 어느 쪽을 먼저 해도 된다. 2가 남아 있어도 1은 자기 조건(키트 원고·글감·분류가 없고 wba-images가 비어 있음)만 맞으면 되돌릴 수 있다.
- 운영 영향: 저장 때 짧은 공유 잠금이 더해짐(정리 실행 중 다시 확인 동안만 기다림). 지우기 모드를 켜기 전에는 표시 표가 비어 있어 저장 결과는 그대로.
- 지문(CR 뺀 본문 md5): new_image_missing 863ca20a0a97f44a6e69374aaeae0eb7 → 605d65ffbc83ca596fb314c95dd4cb3a, still_unused 59aa232d05e63913b2730f4fa1bb3db6 → 154ce470f27fabfcd779b56bf5d172ed.
