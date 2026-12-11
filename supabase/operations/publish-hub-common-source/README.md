# 다섯 채널 공통 원문 운영 SQL(publish-hub-common-source)

migration `20261210160000_publish_hub_common_source.sql`의 운영 준비물. 운영 SQL 편집기에서 한 파일씩, 결과 한 줄을 확인하며 쓴다.

| 파일 | 내용 |
|---|---|
| PRECHECK.sql | 읽기만, 한 줄. 처음: state before, ok_to_apply true. 적용 뒤: state after, applied_ok true. partial·unknown이면 멈춤. 되돌리기 판단 숫자는 POSTCHECK |
| APPLY.sql | migration 바이트 그대로 + begin·commit. 멈춤 검사(이미 있음·안전장치 없음·바꿀 함수 본문이 예상과 다름)는 migration 머리에 있다 |
| POSTCHECK.sql | 읽기만, 한 줄, 적용 뒤에만. ok true여야 다음(4번 APPLY 또는 앱 배포)으로. rollback_blockers(0이어야 되돌리기 가능)·versions_lost_on_rollback(되돌리면 사라질 옛 판 수) |
| ROLLBACK.sql | 4번이 남아 있거나, 키트 글 연결·보관 미리보기·키트 출처 원문이 있으면 멈춤. 아니면 함수 세 개를 앞 판 본문으로 되돌리고 새 표 3·함수 22·칸 5·트리거 2를 지움 |

- 순서: 1 워드프레스 키트 → 2 사진 정리 안전장치 → **3 이것** → 4 블로그 사진·인계 → 앱 배포.
- 되돌리기 순서: **권장**은 앱 → 4 블로그 사진·인계 → 3 공통 원문 → 2 사진 정리 안전장치 → 1 워드프레스 키트.
  SQL이 **강제**하는 조건은 셋이다. 티스토리 확장(20261211170000, 4 다음에 migration으로 넣음)이 남아 있으면 4 ROLLBACK이 멈추고, 4가 남아 있으면 3 ROLLBACK이 멈추고, 3이 남아 있으면 2·1 ROLLBACK이 멈춘다(멈추면 바뀌는 것 없음).
  3을 되돌린 뒤 1과 2는 서로 독립이라 어느 쪽을 먼저 해도 된다. 2가 남아 있어도 1은 자기 조건(키트 원고·글감·분류가 없고 wba-images가 비어 있음)만 맞으면 되돌릴 수 있다.
- 적용 영향: 기존 원문마다 지금 판의 버전 행을 한 번 채운다(내용은 안 바뀜). 기존 초안은 새 칸이 비어 있다. 기존 저장·예약·발행 함수는 그대로.
  옛 앱이 남아 있어도 저장은 그대로 되고, 버전 행·초안 출발 칸은 트리거가 채운다.
- 되돌리기로 잃는 것: 원문 옛 판 기록(POSTCHECK의 versions_lost_on_rollback), 초안 출발 칸, 원문 요청 키. 원문·초안 지금 내용은 그대로.
- 바뀌는 기존 함수 지문(CR 뺀 본문 md5): image_in_use f1018afa959235e112fb0c1a23e5af93 → 960ab5d0e24e9ad79dbc9c4e60b39e85, target_json 2225e3964001334599c56a28d0fdc7b9 → ef937b9c48607901c98a7d9f123ffa7a(4번 뒤 aef15fd72089e14aff1a1ae0874f5e61), item_json 1214dea8e4413a6d993e227c66f91e26 → cf718cad4cbb0856d20b2512e591a1fd.
