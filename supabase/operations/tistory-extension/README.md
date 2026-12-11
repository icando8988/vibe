# 티스토리 확장 운영 SQL

`supabase/migrations/20261211170000_tistory_extension.sql`을 운영 DB에 넣고 되돌리는 준비물이다. 새 표 2(`tistory_extension_connections`, `tistory_extension_jobs`), 색인 1, 함수 2(서비스 역할만 실행)만 더하고 기존 표·함수는 바꾸지 않는다.

| 파일 | 하는 일 |
|---|---|
| PRECHECK.sql | 읽기만, 한 줄. 처음: state before, ok_to_apply true. 적용 뒤: state after, applied_ok true. partial이면 멈춤. tistory_switch는 게시 스위치 지금 값 |
| APPLY.sql | migration 바이트 그대로 + begin·commit. 앞 묶음이 없거나 티스토리 것이 하나라도 있으면 멈춤 |
| POSTCHECK.sql | 읽기만, 한 줄, 적용 뒤에만. ok true여야 앱 배포로. rollback_blockers(발행 작업 행, 0이어야 되돌리기 가능)·connections_lost_on_rollback |
| ROLLBACK.sql | 적용된 상태가 아니거나 발행 작업 행이 있으면 멈춤. 아니면 함수 2·표 2를 지움(블로그 연결도 지워짐) |

- 순서: 1 워드프레스 키트 → 2 사진 정리 안전장치 → 3 공통 원문 → 4 블로그 사진·인계 → **5 이것** → 앱 배포. 되돌리기는 앱 → 5 → 4 → 3 → 2 → 1.
- 4번 ROLLBACK은 이 묶음이 남아 있으면 멈춘다. 티스토리 함수가 4번 인계 표를 쓰지만 plpgsql이라 DB 의존 관계가 없어, 막지 않으면 표만 지워지고 함수가 깨진다.
- 게시 스위치(`distribution_runtime_controls`의 tistory)는 적용·되돌리기 모두 건드리지 않는다. 켜기는 별도 승인.
- 앱 설정: 이전 판의 `TISTORY_AUTO_POSTING_URL`(외부 키트 주소)은 이 판에서 쓰지 않는다. 확장 내려받기는 빌드 때 만드는 `extension-downloads/tistory-auto-blog-extension-latest.zip`.
- 지문(CR 뺀 본문 md5): tistory_extension_web b3c06616bf0fe039ba10885047ac50ba, tistory_extension_request 45e6d0c942fc15cd61f16b84532ccf8e.
