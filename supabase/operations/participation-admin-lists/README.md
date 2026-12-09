# 관리자 캠페인 목록·신청 거르기·실패 알림 다시 보내기 운영 DB 적용 준비물

- 작성: Claude-backend, 2026-12-09 (배정 BE-ADMIN-PARTICIPATION-API msg_d5de438cae2a, 4번째 칸 msg_0f668320291c)
- 대상 migration 1개: `20261209180000_participation_admin_lists_retry.sql`
- 바탕: F03~F05와 R5(`participation-refund-reopen`)가 적용된 운영 DB. **R5 다음에** 적용한다.
- **주인님 운영 DB 적용 승인 뒤에만** 실행한다. 실거래 스위치(TRANSACTIONS_ENABLED 상수 false)는 그대로 꺼져 있다.

## 바뀌는 것

기존 표·함수·제약·권한은 하나도 바꾸지 않는다. 새로 더하는 것만 있다.

| 무엇 | 하는 일 |
|---|---|
| participation_admin_list_campaigns(관리자) | 첫 화면 캠페인 카드와 "오늘 처리할 일" 숫자(직접 판매 캠페인만) |
| participation_admin_search_orders(관리자) | 신청 목록 서버 거르기: 캠페인·칩(all·todo·problem·unpaid·verified·cancelled·refund)·기간·쪽 나누기. 줄에 반려 기록·돌려줄 돈·단추 조건 칸 |
| notification_outbox_admin_retry(관리자) | 실패 알림을 보낼 차례로 되돌림. 사유 필수, 감사 notification.retry, 알림마다 3번까지. 실제 발송은 여전히 없음 |
| participation_admin_order_json(내부) | 신청 한 줄 모양. 아무도 직접 못 부름 |
| 색인 orders_created_at_idx | 기간 거르기·최근 순 쪽 나누기 |

API 세 개는 service_role만 실행할 수 있다.

## 파일

| 파일 | 하는 일 |
|---|---|
| PRECHECK.sql | 읽기만 하는 한 줄 점검. 맨 앞 세 칸(state, ok_to_apply, applied_ok)이 판정, 칸마다 기대값은 파일 머리말 |
| APPLY.sql | migration 바이트 그대로, 한 트랜잭션. migration 자체 멈춤: R5 없음, 새 객체 이미 있음 |
| ROLLBACK.sql | 새 함수 4개와 색인 1개만 지움. 적용 상태가 아니면 멈춤. 감사 기록과 되돌린 알림 상태는 그대로 |

## 적용 순서

1. `PRECHECK.sql`: `state = before`, `ok_to_apply = true`. 아니면 멈추고 한 줄을 그대로 Claude-master에 알린다.
2. `APPLY.sql`을 SQL 편집기에서 한 번에 돌린다.
3. `PRECHECK.sql`을 다시: `state = after`, `applied_ok = true`.

## 되돌리는 순서(가장 나중 것부터)

1. 이 폴더 `ROLLBACK.sql`
2. `participation-refund-reopen/ROLLBACK.sql`(R5)
3. `participation-f03-f05/ROLLBACK.sql`

PGlite에서 이 순서로 모두 통과했다. F03~F05 ROLLBACK을 먼저 돌리면 "적용된 상태가 아닙니다"로 멈춘다(아무것도 안 바뀜).

## 시험(PGlite 0.5.16, PG 18.6)

`tests/db/participation-admin-lists.dbtest.ts`
- 권한, 캠페인 현황 숫자(신청 10가지 상태), 미달 후보·순서·외부 판매 제외
- 거르기 칩 7가지, 칩 숫자는 고른 칩과 상관없이 같은 캠페인·기간 기준, 기간(시작 포함·끝 제외), 쪽 나누기, 잘못된 입력
- 반려 기록 칸과 단추 조건이 실제 반려 취소·늦은 돈 함수 결과와 맞는지
- 다시 보내기: 3번 제한, 보낸 알림·취소한 알림 거절, 보낼 차례면 그대로(replay), 대기열 보호 규칙 그대로
- R5 없는 DB에서 migration 멈춤, PRECHECK → APPLY → 다시 APPLY 멈춤 → ROLLBACK → 목록 = 적용 전 → 다시 ROLLBACK 멈춤 → 다시 APPLY, APPLY 결과 = migration 그대로 올린 DB
