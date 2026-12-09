# F03~F05 참여·입금·환불·알림 대기열 운영 DB 적용 준비물

- 작성: Claude-backend, 2026-12-09 (배정 msg_529a577c8d95)
- 대상 migration 5개(F03~F05 검수 통과, 트리 31eea8a7)
- **주인님 운영 DB 적용 승인 뒤에만** 실행한다. 실거래 켜기는 이것과 별개로 다시 승인 받는다.

## 파일

| 파일 | 하는 일 |
|---|---|
| PRECHECK.sql | 읽기만 하는 한 줄 점검. 적용 전과 적용 뒤에 한 번씩 돌린다. 맨 앞 세 칸(state, ok_to_apply, applied_ok)이 판정이고, 칸마다 기대값은 파일 머리말에 적었다 |
| APPLY.sql | migration 5개를 순서대로 바이트 그대로 붙인 한 묶음. 한 트랜잭션이라 어디서 멈춰도 아무것도 바뀌지 않는다 |
| ROLLBACK.sql | 역순 되돌리기. 한 트랜잭션. 돈 기록이 있으면 멈춘다 |

## 적용 순서

1. `PRECHECK.sql`을 돌린다. `state = before`, `ok_to_apply = true`인지 본다. 아니면 멈추고 한 줄을 그대로 Claude-master에 알린다.
   - `fill_snapshot`이 null이 아니면 이 한 줄을 보관한다(되돌릴 때 근거).
2. `APPLY.sql`을 SQL 편집기에서 한 번에 돌린다. 포함된 순서는 아래와 같다.
   1. `20261209130000_participation_apply_cancel.sql`: F03 참여·취소
   2. `20261209140000_participation_policy_values.sql`: R3 정책 값(DEC-002·003 "추천대로")
   3. `20261209150000_participation_payment_refund.sql`: F04 입금 확인·환불·미달 전액 환불
   4. `20261209155000_participation_policy_guards.sql`: R4 목표 기준·입금 기한 제약
   5. `20261209160000_participation_notification_outbox.sql`: F05 알림 대기열(R2 실패 기록 포함)
3. `PRECHECK.sql`을 다시 돌린다. `state = after`, `applied_ok = true`인지 본다.
4. 앱 배포는 필요 없다. 지금 운영 앱은 이 표와 함수를 쓰지 않는다.

각 파일 안의 멈춤 조건은 그대로 살아 있다.
- R3: 정책 한 줄에 이미 값이 있으면 멈춘다.
- R4: 옛 제약 정의가 다르거나, 목표 기준이 applied인 캠페인 또는 입금 기한이 모집 기간 밖인 캠페인이 있으면 멈춘다.

APPLY 맨 앞의 시작 확인은 새 객체가 이미 있거나 주문·입금·환불 기록이 있으면 멈춘다.

## 운영에서 바뀌는 것(쉬운 말)

**새로 생기는 것**
- 참여 정책 한 줄(계좌 입금 뒤 관리자 확인, 수수료 10%는 판매자 정산에서 뗌, 신청 먼저 입금 나중, 미달이면 전액 환불)
- 새 함수는 모두 30개다. 그 가운데 서버 열쇠로 부를 수 있는 것은 13개다.
  - 참여 신청·취소·만료 정리·캠페인 요약, 입금 확인 요청
  - 관리자 입금 확인·반려·취소·환불·미달 처리·목록, 알림 목록·취소
  - 나머지 17개는 도움 함수와 트리거 함수라서 누구도 직접 부를 수 없다.
  - 회원·비회원(anon, authenticated)이 부를 수 있는 함수는 0개다.
- 보낼 알림을 쌓아 두는 대기열 표와 알림을 못 쌓았을 때의 실패 기록 표. 실제 메일은 보내지 않고, 보내는 일을 하는 부분도 없다.
- 캠페인 기본값: 목표 기준은 입금 확인 수량, 예약 72시간, 1인 상한 5개, 입금 기한은 비워 두면 모집 마감과 같게 채움
- 기존 캠페인 가운데 이 네 칸이 비어 있는 것은 같은 값으로 채운다. 몇 개인지는 PRECHECK `campaigns_fill`로 미리 본다.

**새로 막히는 것**
- 주문·입금·환불 표를 서버 열쇠(service_role)로 직접 넣기·고치기·지우기·통째로 비우기. 이제 위 함수로만 바뀐다(읽기는 그대로).
- 주문·입금·환불·알림 표 통째로 비우기(truncate). 소유자 권한이어도 막힌다.
- 입금·환불 기록 지우기, 금액 바꾸기, 끝난 기록 바꾸기
- 캠페인 목표 기준 'applied'(신청 수량), 모집 기간 밖의 입금 기한

**그대로인 것**
- 실거래 스위치 `TRANSACTIONS_ENABLED`(앱 코드 상수 false). 적용 뒤에도 앱은 신청 함수를 부르지 않으니 실제 주문·입금은 생기지 않는다.
- 앱 화면 변화 0. 이 묶음은 DB만 바꾸고 앱 배포가 없다.
- 회원·관리자 로그인, 자료실, 자동화 키트 등 다른 표

**지금 운영 앱 코드가 막히는 권한을 쓰는 곳: 0** (운영 main 9e9d62c4, 트리 bb73f932 전체 검색)
- `orders`, `payment_records`, `refunds`라는 낱말이 `src`, `scripts`, `extension`, `operations`에 하나도 없다. 그래서 서버 열쇠의 쓰기·truncate를 쓰는 곳도 없다.
- 새 제약·트리거가 걸리는 `campaigns`와 새 표 이름(`participation_policy`, `notification_outbox`, `notification_failures`)도 0
- `participation_`, `notification_` 함수를 부르는 rpc도 0
- 검색이 제대로 도는지는 앱에서 쓰는 `profiles` 표가 잡히는 것으로 확인했다.
- 운영의 truncate는 다른 표(distribution) 검사 스크립트에만 있다.

## 되돌리기

- `ROLLBACK.sql` 하나로 역순(F05 → R4 → F04 → R3 → F03)으로 지운다.
- 끝나면 PRECHECK가 `state = before`, `ok_to_apply = true`로 돌아온다.
- 함수·트리거·표·색인·제약·기본값·권한이 적용 전과 같아진다(PGlite에서 DB 목록 전체 비교로 확인).

**멈추는 경우**
- 적용된 상태가 아니거나 일부만 있음
- 주문·입금·환불 기록이 하나라도 있음
- 주문에 딸린 알림 기록이 있음

캠페인에만 딸린 알림(모집 취소 등)은 발송기가 없어 보낸 적이 없으므로, 표와 함께 지우고 개수를 NOTICE로 알린다.

**되돌리지 않는 것**
- R3가 채운 기존 캠페인 값. 옛 제약에서도 맞는 값이다. 되돌려야 하면 적용 전 `fill_snapshot`으로 따로 한다.
- 감사 기록

## 확인한 것(PGlite, 운영 main 트리 위 migration 전부)

| 경우 | 결과 |
|---|---|
| 빈 DB | 적용 전 before·ok, 적용 뒤 after·applied_ok, 묶음 결과 = 5개 따로 적용한 결과, 두 번 적용 멈춤, 되돌린 뒤 DB 목록 = 적용 전, 두 번 되돌리기 멈춤, 다시 적용 됨 |
| 빈 정책 캠페인 1개 | fill 1과 채우기 전 값 기록, 적용 뒤 채워짐, 모집 취소 알림만 있으면 되돌리기 진행 |
| 목표 기준 applied 캠페인 | ok_to_apply false, APPLY는 R4에서 멈추고 아무것도 안 바뀜 |
| 입금 기한 > 마감 캠페인 | 같음 |
| 주문이 이미 있음 | ok_to_apply false, APPLY 시작 확인에서 멈춤 |
| F03만 적용된 상태 | state partial, APPLY·ROLLBACK 모두 멈춤 |
| 적용 뒤 주문 생김 | ROLLBACK 멈춤, 아무것도 안 지움 |

## R2(12-09 운영 PRECHECK 멈춤 뒤)

- 운영에서 PRECHECK가 `con_md5` 한 칸만 달라 멈췄다(운영 쓰기 0).
- 원인: PGlite(PostgreSQL 18)는 NOT NULL도 제약 목록에 넣는다(네 표에 36개). 운영은 넣지 않는다.
- 운영 제약 59개는 PGlite의 NOT NULL이 아닌 제약 59개와 이름과 정의까지 모두 같다. 정의가 다른 제약은 0개다.
- 그래서 `con_md5`는 NOT NULL을 빼고 C 정렬로 재게 고쳤다. NOT NULL 여부는 `cols_md5`(is_nullable)가 따로 본다.
- 바뀐 기대값
  - 적용 전: 운영 값 `b4e8544f6ab745a7f1dcd1d45bf965e8`
  - 적용 뒤: `0e8186b96e54f9dbb40bad90f22fa241`. 운영 목록에서 goal_basis 정의를 바꾸고 입금 기한 제약을 더해 따로 잰 값과 PGlite 값이 같다.
- APPLY와 ROLLBACK에는 지문 비교가 없어서 바뀐 것이 없다.

## 기존 함수 지문(LF·CRLF 두 값 허용)

| 함수 | LF | CRLF |
|---|---|---|
| orders_guard_update | 37a723b2a994719d905a0a3e5e30d409 | c099a41025b008dac2b3409a07a54a27 |
| set_updated_at | 1c4318bee4240d4113d86fad7eb15623 | 608ef48381668ad5cc300914a52c93f5 |

## R5 적용 뒤(2026-12-09 보완)

- R5(`participation-refund-reopen`)가 `orders_guard_update` 본문을 바꾸므로, R5 적용 뒤 이 폴더 PRECHECK는 `orders_guard_md5` = fbd75411b329517cc72988805bdb40b3(LF) 또는 9b4263c68956590f329be5f6a68fa163(CRLF)이 되어 `state = partial`, `applied_ok = false`를 낸다. **거짓 경보**다. 그때는 R5 폴더 PRECHECK의 `state = after`로 본다.
- 되돌릴 때는 가장 나중 것부터: 관리자 목록(participation-admin-lists) → R5 → 이 폴더 ROLLBACK. 이 폴더 ROLLBACK을 먼저 돌리면 "적용된 상태가 아닙니다"로 멈춘다(아무것도 안 바뀜). R5를 되돌리면 이 폴더 PRECHECK가 다시 `after`, `applied_ok = true`.
- 이 폴더 SQL 파일(PRECHECK·APPLY·ROLLBACK)은 바꾸지 않았다(운영 적용 때 쓴 바이트 그대로).

## migration 적용 기록

`supabase_migrations.schema_migrations`는 건드리지 않는다. 지금까지처럼 SQL 편집기로 직접 적용한다.
