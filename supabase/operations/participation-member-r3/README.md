# BE-MEMBER-PARTICIPATION R3 운영 준비물

- 작성: Claude-backend, 2026-12-09 (Claude-master msg_fc3341331459 Design 시안 서버 몫, msg_476afad02793 주인님 결정 11항 회원 환불 계좌, msg_6e6fdf0203e1 R2 검수 낮은 것)
- 대상 migration 1개: `20261209210000_participation_member_r3.sql`
- **앞 조건: 회원 준비(R2, `participation-member-ready`) 적용됨.** 주인님 운영 DB 적용 승인 뒤에만 실행한다.

## 바뀌는 것

| 무엇 | 어떻게 |
|---|---|
| 신청 거절 문장 | "1인 최대 N개", "남은 수량은 N개" → "권" |
| 회원 취소 | 책을 보낸 뒤(shipped·delivered·released)는 거절("책을 보낸 뒤에는 취소할 수 없습니다. 받으신 뒤 문의해 주세요."). 관리자 취소와 같은 조건. 회원 목록 `can_cancel`도 같게 |
| 입금 반려 | 관리자가 회원에게 보일 문장(선택, 300자)을 따로 적음 → `payment_records.member_message`. 회원 목록 `last_report.member_message`(반려된 기록일 때만). 감사 기록의 반려 사유는 내부용 그대로. 함수 인자 하나 늘림(기본값 null, 기존 4개 인자 호출 그대로 동작) |
| 회원 환불 계좌 | 표 `participation_refund_accounts`(암호문 봉투만), 함수 `participation_member_set_refund_account`·`participation_admin_get_refund_account`, 환불 완료 때 지우는 트리거. 알림 종류 `admin.refund_account_submitted` 추가 |

## 회원 환불 계좌 규칙(결정 11항)

- 환불이 접수된(requested·processing) **본인 주문에만** 적는다. 송금을 시작한(processing) 뒤에는 바꿀 수 없다(처음 적기는 가능).
- 서버가 AES-256-GCM으로 암호화해 봉투만 저장한다. 키는 기존 API 키 저장소와 같은 `DISTRIBUTION_TOKEN_KEY` 키링. **켜기 전에 Vercel Production에 이 이름이 있는지 설정 화면에서 이름만 확인**(값은 보지 않음. API 키 저장소가 운영에서 동작 중이면 이미 있는 것). 없으면 환불 계좌 적기·보기가 503으로 닫힌다. AAD에 주문 번호가 묶여 다른 주문으로 옮긴 봉투는 풀리지 않는다.
- 표는 RLS 켜짐, anon·authenticated·service_role 직접 권한 없음(함수로만). 회원 목록에는 `refund_account { submitted, submitted_at, can_submit }`만, 계좌 원문은 회원에게도 다시 보여 주지 않는다.
- 관리자만 본다(`getRefundAccount`, 볼 때마다 감사 `participation.refund_account_view`). 적기는 감사 `participation.refund_account_submit` + 관리자 알림. **감사·알림·오류 문장에 계좌 원문 없음.**
- 환불이 완료(completed)되면 트리거가 지운다. 환불 반려면 남긴다(다시 접수 대비).
- 키를 바꿀 때는 키링에 옛 판 키를 남겨 둔다(옛 봉투를 풀려면). 키가 없어 풀 수 없으면 관리자 화면에 "회원에게 다시 적어 달라고 안내" 문장이 나온다.

## 파일

| 파일 | 하는 일 |
|---|---|
| PRECHECK.sql | 읽기만, 한 줄. state·ok_to_apply·applied_ok, r2_ready, new_objects(0 → 7), old_reject_exists, kinds_old/kinds_new, sr_exec(3), client_exec(0), table_open(false). 바꿀 함수 넷은 지문으로 판(운영 CRLF도 줄끝 맞춰 비교) |
| APPLY.sql | migration 바이트 그대로, 한 트랜잭션. 자체 멈춤: R2 없음, 새 객체 있음, 바꿀 함수가 예상한 판이 아님, 알림 종류 목록이 R2 17개(또는 R3 ROLLBACK 뒤 18개)가 아님 |
| ROLLBACK.sql | 새 객체 삭제 + 신청·취소·반려·회원 목록 함수를 옛 판(R2까지)으로. **회원이 적은 환불 계좌·반려 문장은 지워짐**(감사 기록은 남음). 새 종류 알림이 쌓였으면 알림 종류 목록은 넓힌 채로 두고 NOTICE. 그 상태에서 다시 APPLY 가능. 적용한 판이 아니면 멈춤 |

## 순서

1. (R2 적용 뒤) `PRECHECK.sql`: `state = before`, `ok_to_apply = true`.
2. `APPLY.sql`을 SQL 편집기에서 한 번에.
3. `PRECHECK.sql` 다시: `state = after`, `applied_ok = true`.

- 서버(이 diff)와 DB는 **DB 먼저**가 원칙이다. 다만 서버가 먼저 나가도 기존 기능은 그대로 동작한다: 반려는 회원용 문장이 있을 때만 새 인자를 보내고, 환불 계좌 함수는 없으면 "지금은 처리할 수 없습니다"로 닫힌다.

## API

| 경로·함수 | 내용 |
|---|---|
| POST /api/participations/:id/refund-account | 회원. 본문 `{ bank_name, account_number, holder_name }`(계좌번호 숫자·하이픈 6~40자, 빈칸은 빼고 저장, 은행·예금주 1~40자). 200 `{ ok, message, submitted_at }`(원문 없음). 409 환불 접수 전·송금 시작 뒤 바꾸기, 403 남의 주문, 422 입력, 503 꺼짐·키 없음 |
| admin-service `getRefundAccount({ actorId, orderId })` | 관리자. detail `{ submitted, submitted_at, refund_status, account: { bank_name, account_number, holder_name } }`, 안 적었으면 `submitted: false` |
| admin-service `rejectReport({ ..., reason, memberMessage? })` | `reason`은 내부(감사), `memberMessage`는 회원 화면(선택, 300자) |
