# 발행 허브 H1: 허브 DB 운영 준비물

- migration: `supabase/migrations/20261209220000_publish_hub.sql`
- 설계: `.ai/results/BE-PUBLISH-HUB-DESIGN-20261209-CC-BACKEND-01.md`, 결정 DEC-DOMAIN-PUBLISH-HUB 5~8항
- 회원 R2·R3와 상관없다(그것들이 있어도, 없어도 적용된다).
- 적용은 주인님 승인 뒤 Claude-master가 한다. 이 폴더는 준비물만이다.

## 무엇이 바뀌나

| 무엇 | 내용 |
|---|---|
| 새 표 3개 | `publish_hub_items`(기본 콘텐츠), `publish_hub_targets`(플랫폼마다 한 줄), `publish_hub_settings`(워드프레스 주소·사용자 이름·기본 분류·글 상태, 처음은 임시 글). RLS 켜짐, 모든 역할(서버 키 포함)에서 직접 접근 회수 |
| 새 함수 21개 | 서버(service_role) 실행 16개, 아무도 못 부르는 내부 도우미 5개 |
| 게시 스위치 | scope에 `wordpress`·`tistory`를 더하고 두 행을 **꺼짐**으로 넣음. 변경 함수는 6개 scope를 받음 |
| 기존 스위치 읽기 함수 | 원래 네 행(global·blog·threads·instagram)만 돌려줌. 지금 서버 코드는 모르는 scope가 한 줄이라도 오면 전체를 닫힘으로 보기 때문에, DB를 먼저 적용해도 쓰레드·인스타·블로그 판정과 스위치 화면이 그대로다. 허브용은 새 함수 `distribution_get_hub_live_controls` |
| API 키 저장소 | provider 제약에 `wordpress_app_password` 하나 추가(값은 서버가 암호화한 봉투만). 연결 화면 키 목록에는 나오지 않음 |

비밀값은 이 표들에 없다. 감사 기록·오류 문장에도 없다.

## 파일

| 파일 | 하는 일 |
|---|---|
| PRECHECK.sql | 읽기만, 한 줄. state(before/after/partial)·ok_to_apply·applied_ok, new_objects(0 → 26), sr_exec(17), client_exec(0), hidden_exec(false), table_open(false), guard_triggers(2, 발행 줄 보호 트리거), hub_switches_off(true) |
| APPLY.sql | migration 바이트 그대로를 한 트랜잭션으로. 멈춤 조건은 migration 머리(새 객체 없음, 스위치 함수 두 개 지문 LF·CRLF, scope 목록 네 개, provider 목록 16개) |
| ROLLBACK.sql | 허브 표·함수를 지우고 스위치·provider 목록과 스위치 함수 두 개를 옛 판으로. **허브 자료(원문, 워드프레스 비밀번호, 워드프레스·티스토리 스위치 변경 기록)가 하나라도 있으면 멈춘다**(그때는 Claude-master에 알림) |

## 적용 순서

1. `PRECHECK.sql`: `state = before`, `ok_to_apply = true`.
2. `APPLY.sql`을 SQL 편집기에서 한 번에.
3. `PRECHECK.sql` 다시: `state = after`, `applied_ok = true`, `hub_switches_off = true`.

서버 코드(허브 서버 함수)는 DB보다 먼저 배포하지 않는다. 먼저 나가도 허브 함수가 없다는 오류로 "처리하지 못했습니다"만 나오고 기존 기능에는 영향이 없지만, DB 먼저가 원칙이다.

## 켜기는 따로

- 적용 직후 워드프레스·티스토리 스위치는 꺼져 있다. 허브 발행기(H3)와 워드프레스 어댑터(H2)가 들어간 뒤, 주인님 승인으로 플랫폼마다 켠다.
- 워드프레스 연결 시험은 도메인 이전(blog 하위 주소) 뒤에 한다.
- 마지막 게시 단계는 자동으로 다시 보내지 않는다. 결과를 모르면(`unknown`) 관리자가 플랫폼에서 확인한 뒤 "주소 적기" 또는 "다시 보내기 1회 승인(사유 필수)"만 할 수 있다.
