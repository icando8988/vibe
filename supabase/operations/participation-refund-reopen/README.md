# F04 R5 반려 환불 다시 접수·늦게 온 돈 운영 DB 적용 준비물

- 작성: Claude-backend, 2026-12-09 (배정 msg_20a3174e3324, 결정 기록 DEC-002-003-PAYMENT-POLICY-20261209 9·10항 가안, 주인님 "둘 다 가")
- 대상 migration 1개: `20261209170000_participation_refund_reopen_late_money.sql` (sha256 68e27e8b…)
- 바탕: F03~F05가 이미 적용된 운영 DB(main 6ca627f, 트리 179c9352)
- **주인님 운영 DB 적용 승인 뒤에만** 실행한다. 실거래 스위치(TRANSACTIONS_ENABLED 상수 false)는 그대로 꺼져 있다.

## 바뀌는 것

| 무엇 | 전 | 뒤 |
|---|---|---|
| 주문 보호 규칙(orders_guard_update) | 환불 완료·반려는 끝 상태 | 같음. 다만 접수(requested) 환불 기록이 실제로 있을 때만 requested로 다시 열 수 있음 |
| 환불 유일 색인 | 진행 중+완료 환불은 주문당 하나(refunds_one_open_per_order) | 진행 중 환불만 주문당 하나(refunds_one_active_per_order), 완료 환불은 여러 개 가능 |
| 환불 넣기 검사(새 트리거 refunds_amount_guard) | 없음(완료할 때만 합계 검사) | 넣을 때 requested로만 시작, 진행 중+완료 합계 + 이번 금액 <= 받은 돈 |
| 반려 취소(새 함수 participation_admin_reopen_refund) | 없음 | 관리자만, 사유 필수, 반려 기록은 두고 남은 돈 전부로 새 환불 접수, 감사 refund.reopen |
| 늦게 온 돈(새 함수 participation_admin_record_late_payment) | 없음 | 환불 끝난(완료·반려) 취소·만료 주문에 mismatch 입금 기록, 그 금액만큼 새 환불 접수, 감사 payment.late_after_refund |

새 함수 두 개는 service_role만 실행할 수 있다. 금액 트리거 함수는 아무도 직접 부를 수 없다. 표 권한·제약은 바뀌지 않는다.

## 파일

| 파일 | 하는 일 |
|---|---|
| PRECHECK.sql | 읽기만 하는 한 줄 점검. 맨 앞 세 칸(state, ok_to_apply, applied_ok)이 판정, 칸마다 기대값은 파일 머리말 |
| APPLY.sql | 새 객체가 이미 있거나 F03~F05가 없으면 멈추는 확인 + migration 바이트 그대로. 한 트랜잭션 |
| ROLLBACK.sql | 새 함수·트리거·색인을 지우고 옛 색인과 옛 주문 보호 본문을 되살림. 한 트랜잭션 |

## 적용 순서

1. `PRECHECK.sql`: `state = before`, `ok_to_apply = true`인지 본다. 아니면 멈추고 한 줄을 그대로 Claude-master에 알린다.
2. `APPLY.sql`을 SQL 편집기에서 한 번에 돌린다. migration 자체 멈춤 조건(운영 주문 보호 본문 지문 LF·CRLF, 옛 색인 있음, 진행 중 환불 중복 없음)도 함께 돈다.
3. `PRECHECK.sql`을 다시: `state = after`, `applied_ok = true`.

## 지문(운영 판 기준)

- 주문 보호 본문 md5: 전 `37a723b2…`(LF) 또는 `c099a410…`(CRLF), 뒤 `fbd75411b329517cc72988805bdb40b3`(LF) 또는 `9b4263c68956590f329be5f6a68fa163`(CRLF)
- 제약 지문 con_md5: `0e8186b96e54f9dbb40bad90f22fa241`(전후 같음). NOT NULL 제외(`contype <> 'n'`), `collate "C"` 정렬. PGlite(PG18)와 운영이 같은 값을 내도록 한 계산식(F03~F05 PRECHECK R2와 같음)

## 되돌리기

- `ROLLBACK.sql`은 적용된 상태가 아니면 멈춘다.
- 반려 취소·늦은 돈으로 **진행 중·완료 환불이 둘 이상인 주문**이 생겼으면 멈춘다(옛 색인을 만들 수 없음). 이때는 주인님 결정이 먼저다. PRECHECK의 `multi_refund_orders`가 그 수다.
- 입금·환불·감사 기록은 지우지 않는다. 주문 보호 본문은 옛 LF판으로 돌아간다(운영이 CRLF였어도 내용은 같음).
- **되돌리는 순서는 가장 나중 것부터**: 관리자 목록(participation-admin-lists, 적용했다면) → 이 R5 → F03~F05(participation-f03-f05). F03~F05 ROLLBACK을 R5보다 먼저 돌리면 "적용된 상태가 아닙니다"로 멈춘다(아무것도 안 바뀜). PGlite에서 이 순서로 모두 통과.
- R5 적용 뒤에는 F03~F05 PRECHECK가 `state = partial`, `applied_ok = false`를 낸다. `orders_guard_md5` 칸이 이 R5의 새 본문 지문(fbd75411…/9b4263c6…)이 되기 때문이고 고장이 아니다. F03~F05 적용 상태는 이 폴더 PRECHECK의 `state = after`로 본다. R5를 되돌리면 F03~F05 PRECHECK가 다시 `after`, `applied_ok = true`가 된다.

## 시험(PGlite 0.5.16, PG 18.6)

`tests/db/participation-refund-reopen.dbtest.ts`가 F03~F05까지 올린 DB에서 실제로 돌린다.
- PRECHECK before → APPLY → after·applied_ok → 다시 APPLY 멈춤 → ROLLBACK → DB 목록(함수 본문·트리거·색인·제약·실행 권한) = 적용 전 → 다시 ROLLBACK 멈춤 → 다시 APPLY
- APPLY 결과 DB 목록 = migration을 그대로 올린 DB 목록
- 완료 환불 둘인 주문이 있으면 ROLLBACK 멈춤, 아무것도 안 바뀜
- 주문 보호 본문이 운영과 다르면 migration 멈춤, 아무것도 안 바뀜
