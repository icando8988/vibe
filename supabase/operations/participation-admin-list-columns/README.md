# BE-ADMIN-LIST-COLUMNS 운영 준비물

- 작성: Claude-backend, 2026-12-09 (Claude-master msg_38f66a366d40, Front ADMIN-R3 요청 msg_deb744f13898)
- 대상 migration 1개: `20261209230000_participation_admin_list_columns.sql`
- **앞 조건: 회원 R2(`participation-member-ready`)·R3(`participation-member-r3`) 적용됨.** 주인님 운영 DB 적용 승인 뒤에만 실행한다.
- 표·권한·데이터 변경 없음. 관리자 읽기 함수 두 개에 칸만 더한다.

## 바뀌는 것

| 함수 | 더하는 칸 |
|---|---|
| `participation_admin_list_campaigns` | `detail.campaigns[].payment_account_id` — 이 캠페인의 입금 계좌 줄 번호(uuid). 비면 null = 사이트 기본 계좌. 계좌 번호·은행·예금주는 싣지 않음 |
| `participation_admin_search_orders` | `detail.items[].refund_account_submitted` — boolean. 환불이 접수·진행(requested·processing)이고 회원이 환불 계좌를 적었을 때만 true. 계좌 값·끝자리·봉투는 싣지 않음 |

- 두 함수는 운영에 이미 적용된 판(캠페인 목록 = 0원 수정 묶음 190000, 신청 검색 = admin-lists 묶음 180000)을 그 파일을 고치지 않고 새 migration에서 다시 만든다.
- 다른 칸·거르기·쪽 나누기·권한(service_role만)은 그대로.

## 지문(본문 md5, 줄끝 CR을 뺀 값)

| 함수 | 적용 전(운영 지금) | 적용 뒤 |
|---|---|---|
| participation_admin_list_campaigns(uuid) | 9bb20225bc8ce675ab936f6fe49f1ba3(0원 수정 PRECHECK 기록과 같음) | 1203f4c97d9d569c102bc846ef59af44 |
| participation_admin_search_orders(7개 인자) | 2a696734c491415e0992e20c55f8538e(admin-lists APPLY 본문과 같음) | 114bfa1dbb4a52252612d2096ae5aeea |

## 파일

| 파일 | 하는 일 |
|---|---|
| PRECHECK.sql | 읽기만, 한 줄. state(before·after·partial), ok_to_apply, applied_ok, r3_ready, sr_exec(2), client_exec(0) |
| APPLY.sql | migration 바이트 그대로, 한 트랜잭션. 자체 멈춤: R2·R3 없음, 바꿀 함수가 예상한 판이 아님(운영 CRLF는 줄끝 맞춰 비교) |
| ROLLBACK.sql | 적용한 판일 때만 두 함수를 옛 판으로. 데이터 변경 없음 |

## 순서

1. PRECHECK → `state = before`, `ok_to_apply = true` 확인. 아니면 멈추고 Claude-master에 알림.
2. APPLY → 끝까지 오류 없음.
3. PRECHECK → `state = after`, `applied_ok = true`.
4. 되돌릴 때 ROLLBACK → PRECHECK `state = before`.

- 배포 순서: DB 먼저(칸이 없어도 지금 화면은 안내로 대신하므로 어느 쪽이 먼저여도 깨지지 않음).
