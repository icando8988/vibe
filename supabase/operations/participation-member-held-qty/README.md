# BE-MEMBER-HELD-QTY 운영 준비물

- 작성: Claude-backend, 2026-12-09 (Claude-master msg_dfbd43974fb4, 책 공개 읽기 검수 낮은 것)
- 대상 migration 1개: `20261209240000_participation_member_held_qty.sql`
- **회원 묶음(R2·R3·관리자 목록 칸)과 함께 운영 적용합니다.** 주인님 운영 DB 적용 승인 뒤에만 실행합니다.
- 새 함수 하나만 만듭니다. 표, 기존 함수, 데이터는 바꾸지 않습니다.

## 바뀌는 것

| 함수 | 하는 일 |
|---|---|
| `participation_member_held_qty(p_user_id uuid, p_campaign_id uuid) → integer` | 회원 한 명이 캠페인 하나에 잡은 수량(진행·취소 요청·완료 상태의 수량 합, 없으면 0, 인자가 null이면 null). 신청 함수의 1인 상한 셈과 같은 조건입니다. service_role만 실행합니다 |

- 책 화면(`/books`)의 "내가 잡은 수량"이 회원 목록 함수(200건 한도) 대신 이 함수를 캠페인마다 부릅니다. 다른 캠페인 주문이 많아도 적게 세지 않습니다.
- **배포 순서: DB 먼저.** 이 함수가 없는데 새 서버가 배포되면 로그인 회원의 책 화면이 "잠시 뒤 다시"(unavailable)로 바뀝니다. 비로그인은 영향이 없습니다.

## 지문(본문 md5, 줄끝 CR을 뺀 값)

- 적용 뒤 `55464e9ce1ddd6befa53f3a17e828ccb`

## 파일

| 파일 | 하는 일 |
|---|---|
| PRECHECK.sql | 읽기만, 한 줄. state(before·after·partial), ok_to_apply, applied_ok, fn_exists, sr_exec(true), client_exec(0) |
| APPLY.sql | migration 바이트 그대로, 한 트랜잭션. 자체 멈춤: 함수가 이미 있음 |
| ROLLBACK.sql | 적용한 판일 때만 함수를 지웁니다. **서버를 먼저 옛 판으로 되돌린 뒤** 실행합니다 |

## 순서

1. PRECHECK → `state = before`, `ok_to_apply = true`.
2. APPLY → 오류 없음.
3. PRECHECK → `state = after`, `applied_ok = true`.
4. 되돌릴 때: 서버 되돌림 → ROLLBACK → PRECHECK `state = before`.
