# 블로그 초안 사진·티스토리 인계 운영 SQL(publish-hub-blog-images-handoff)

migration `20261210170000_publish_hub_blog_images_handoff.sql`의 운영 준비물. 공통 원문(`../publish-hub-common-source/`) 다음에만 넣는다.

| 파일 | 내용 |
|---|---|
| PRECHECK.sql | 읽기만, 한 줄. 처음: state before, ok_to_apply true. 적용 뒤: state after, applied_ok true. partial·unknown이면 멈춤 |
| APPLY.sql | migration 바이트 그대로 + begin·commit. 멈춤 검사(새 표 있음·공통 원문 없음·blog_posts.extension_handoff_at 없음·target_json 본문 다름)는 migration 머리에 있다 |
| POSTCHECK.sql | 읽기만, 한 줄, 적용 뒤에만. ok true여야 앱 배포로. rollback_blockers(0이어야 되돌리기 가능) |
| ROLLBACK.sql | 티스토리 확장(20261211170000)이 남아 있거나, 사진 사본 등록이나 인계 묶음이 있으면 멈춤. 아니면 target_json을 공통 원문 판으로 되돌리고 새 표 2·함수 8를 지움 |

- 순서: 1 → 2 → 3 공통 원문 → **4 이것** → 앱 배포.
- 되돌리기 순서: **권장**은 앱 → 4 블로그 사진·인계 → 3 공통 원문 → 2 사진 정리 안전장치 → 1 워드프레스 키트.
  SQL이 **강제**하는 조건은 셋이다. 티스토리 확장(20261211170000, 4 다음에 migration으로 넣음)이 남아 있으면 4 ROLLBACK이 멈추고, 4가 남아 있으면 3 ROLLBACK이 멈추고, 3이 남아 있으면 2·1 ROLLBACK이 멈춘다(멈추면 바뀌는 것 없음).
  3을 되돌린 뒤 1과 2는 서로 독립이라 어느 쪽을 먼저 해도 된다. 2가 남아 있어도 1은 자기 조건(키트 원고·글감·분류가 없고 wba-images가 비어 있음)만 맞으면 되돌릴 수 있다.
- 적용 영향: 기존 표·자료는 바꾸지 않는다. 초안 JSON에 archived 칸이 더해진다(target_json ef937b9c48607901c98a7d9f123ffa7a → aef15fd72089e14aff1a1ae0874f5e61).
- 저장소(storage) 설정은 바꾸지 않는다. 사본 등록 없이 공개 보관함에 있는 객체는 정리 후보가 되지 않는다.
