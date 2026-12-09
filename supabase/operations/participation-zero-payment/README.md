# BE-ZERO-PAYMENT-FIX 0원 입금 기록 고치기 운영 DB 적용 준비물

- 작성: Claude-backend, 2026-12-09 (Claude-master 승인 msg_ff3604866d7d, 판단은 BE-ADMIN-PARTICIPATION-API 보고서 끝 절)
- 대상 migration 1개: `20261209190000_participation_zero_payment_fix.sql`
- **주인님 운영 DB 적용 승인 뒤에만** 실행한다. 실거래 스위치(TRANSACTIONS_ENABLED 상수 false)는 그대로 꺼져 있다.

## 왜

관리자가 입금 확인에 0원을 넣으면 그 주문은 금액 다름(mismatch) + 받은 돈 0원이 되고, 그 뒤 관리자 취소·취소 요청 승인이 CONFLICT로 막혔다. 같은 취소 함수를 쓰는 미달 전액 환불은 이 주문을 조용히 건너뛰어(캠페인은 모집 취소인데 주문만 진행 중으로 수량을 쥠), 기한 지남 처리도 이 주문을 닫지 않았다.

## 바뀌는 것(함수 6개 본문, 표시한 곳만. 표·제약·권한은 그대로)

1~5는 운영에 적용된 F03~F05 함수, 6은 관리자 목록 migration(20261209180000) 함수다. 6은 관리자 목록 검수(TEST-BE-ADMIN-PARTICIPATION-API-QA-20261209-CC-TEST-01)의 낮은 것 2가지를 Claude-master 지시(msg_4d917595bdb6)로 함께 넣은 것이다.

| 함수 | 전 | 뒤 |
|---|---|---|
| participation_admin_cancel_core | 입금 전만 환불 없이 취소, 금액 다름 + 받은 돈 0원은 CONFLICT | 입금 전 또는 금액 다름 + 받은 돈 0원 = 환불 없이 취소·수량 되돌림. 닫힌 주문 + 받은 돈 0원은 "이미 닫힌 주문"(replay) |
| participation_admin_verify_payment | 받은 금액 0~1억 | 1~1억(들어온 돈이 없으면 입금 내역 없음) |
| participation_expire_campaign / participation_expire_due | 입금 전만 기한 지남 | 입금 전 + 금액 다름이면서 받은 돈 0원도 기한 지남(일부라도 받은 주문은 그대로 안 닫음) |
| participation_admin_close_shortfall | 결과 숫자 refunds_requested가 금액 다름 주문을 모두 셈 | 실제로 환불을 접수한 주문(받은 돈 > 0)만 셈 |
| participation_admin_list_campaigns | todo·problem을 상태별 건수를 더해 셈(한 주문이 두 번 세짐, 실측 카드 6 / 칩 5), 목표 기준이 없어도 미달 후보 true | todo·problem은 신청 거르기 칩과 같은 조건의 주문 수, 미달 후보는 목표 기준 verified일 때만(close_shortfall이 POLICY_PENDING을 내는 캠페인은 후보 아님) |

## 파일

| 파일 | 하는 일 |
|---|---|
| PRECHECK.sql | 읽기만, 한 줄. state·ok_to_apply·applied_ok, 여섯 함수 본문 지문(LF·CRLF), 정보 칸 zero_mismatch_open(받은 돈 0원인데 열려 있는 금액 다름 주문 수)·zero_records(0원 입금 기록 수) |
| APPLY.sql | migration 바이트 그대로, 한 트랜잭션. migration 자체 멈춤: 여섯 함수 중 하나라도 운영 본문 지문(LF·CRLF)이 아니면 |
| ROLLBACK.sql | 여섯 함수를 원본 migration(20261209130000·150000·180000)의 옛 본문 바이트 그대로(LF) 되돌림. 적용 상태가 아니면 멈춤. 기록은 안 건드림 |

## 관리자 목록 준비물과 합칠지: 따로 둔다

- 관리자 목록(participation-admin-lists)은 검수 중이고 APPLY 바이트가 정해져 있다. 합치면 그 지문이 바뀐다.
- 성격이 다르다. 관리자 목록은 새 객체만 더하고 지우면 끝이다. 이것은 운영 함수 본문을 바꾸고, 되돌릴 때 옛 본문을 되살린다.
- 다만 순서는 정해져 있다. 이것은 관리자 목록의 participation_admin_list_campaigns 본문을 바꾸므로 **관리자 목록이 먼저** 적용돼 있어야 한다(없으면 migration이 멈춤). 적용은 **R5 → 관리자 목록 → 이것**, 되돌리기는 거꾸로 **이것 → 관리자 목록 → R5 → F03~F05**. 관리자 목록 ROLLBACK을 먼저 돌리면 그 함수가 지워져 이것의 ROLLBACK이 멈춘다(본문 지문 없음).
- 관리자 목록 PRECHECK는 함수 본문을 보지 않으므로(있는지·권한만) 이것을 적용한 뒤에도 after·applied_ok true 그대로다.

## 적용 순서

1. `PRECHECK.sql`: `state = before`, `ok_to_apply = true`. 아니면 멈추고 한 줄을 그대로 Claude-master에 알린다. `zero_mismatch_open`·`zero_records`는 기록해 둔다(실거래 꺼짐이라 0이 정상).
2. `APPLY.sql`을 SQL 편집기에서 한 번에 돌린다.
3. `PRECHECK.sql`을 다시: `state = after`, `applied_ok = true`.

## 다른 점검 파일과의 관계

다른 점검 파일(F03~F05, R5, 관리자 목록)은 이 여섯 함수의 본문을 보지 않으므로, 이 적용으로 새 거짓 경보는 생기지 않는다. PGlite에서 전부 적용한 DB로 확인: F03~F05 partial(R5 때문, 그쪽 README에 적은 거짓 경보), R5·관리자 목록·이것 모두 after·applied_ok true.

## 시험(PGlite 0.5.16, PG 18.6)

`tests/db/participation-zero-payment.dbtest.ts`
- 입금 확인 0원·음수·NULL 거절, 1원은 금액 다름
- 받은 돈 0원 금액 다름(예전 기록을 소유자 SQL로 만듦): 관리자 취소(환불 없음·수량 되돌림·감사), 닫힌 뒤 다시 취소는 replay, 회원 취소 요청 → 관리자 승인, 미달 전액 환불(건너뛰지 않음, 환불 건수 1), 기한 지남(0원은 닫힘, 일부 받은 주문은 남음), 일부 받은 주문 취소는 지금처럼 전액 환불
- 캠페인 목록: 입금 알림 + 취소 요청에 함께 걸린 주문은 처리할 일 1(칩 숫자와 같음), 목표 기준 없는 캠페인은 미달 후보 false이고 실제 미달 처리도 POLICY_PENDING
- 본문이 운영과 다르면 migration 멈춤, PRECHECK → APPLY → 다시 APPLY 멈춤 → ROLLBACK → 목록 = 적용 전 → 다시 ROLLBACK 멈춤 → 다시 APPLY, APPLY 결과 = migration 그대로 올린 DB
