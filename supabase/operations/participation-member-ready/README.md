# BE-MEMBER-PARTICIPATION R2 회원 신청 준비 묶음: 운영 준비물과 실거래 켜기 점검표

- 작성: Claude-backend, 2026-12-09 (Claude-master 배정 msg_c50fd8bc4aa9, R2 결정 msg_c14c5e4824b4, 주인님 실거래 켜기 승인 12-09)
- 대상 migration 1개: `20261209200000_participation_member_ready.sql`
  1. 알림 종류 두 가지 추가(admin.bank_account_changed, admin.live_switch_changed). 옛 목록 15개가 정확히 같을 때만
  2. 즉시 끄기 DB 스위치 `participation_live_switch`(기본 꺼짐)와 함수 3개(확인·보기·바꾸기)
  3. 입금 계좌 `participation_bank_accounts`, 캠페인 열 `payment_account_id`, 함수 4개(목록·저장·캠페인 계좌·끝 네 자리 내부용)
  4. 회원 본인 신청 목록 `participation_member_orders`(진행 중 주문에만 입금 계좌)
- **주인님 운영 DB 적용 승인 뒤에만** 실행한다. 적용 직후 DB 스위치 꺼짐, 계좌 0개.

## 파일

| 파일 | 하는 일 |
|---|---|
| PRECHECK.sql | 읽기만, 한 줄. state·ok_to_apply·applied_ok, f05_ready, kinds_old/kinds_new, new_objects(0 → 11), fns_match(새 함수 8개 지문 LF·CRLF), sr_exec(7), client_exec(0), hidden_exec(false) |
| APPLY.sql | migration 바이트 그대로, 한 트랜잭션. 자체 멈춤: F03~F05 없음, 새 객체 있음, 알림 종류 목록이 옛 15개와 다름 |
| ROLLBACK.sql | 새 함수 8개·캠페인 열·표 2개를 지움(**입력한 계좌·스위치 기록도 지워짐**, 감사 기록은 남음). 새 종류 알림이 이미 쌓였으면 알림 종류 목록은 넓힌 채로 두고 NOTICE만(대기열은 지울 수 없음). 그 상태(17개)에서 다시 APPLY해도 된다. 적용한 판이 아니면 멈춤 |

## 적용 순서

묶어서 적용한다면 **R5 → 관리자 목록 → 0원 수정 → 이것**, 되돌리기는 거꾸로. 이것은 다른 새 함수와 겹치지 않는다.

1. `PRECHECK.sql`: `state = before`, `ok_to_apply = true`.
2. `APPLY.sql`을 SQL 편집기에서 한 번에.
3. `PRECHECK.sql` 다시: `state = after`, `applied_ok = true`.

**R3(`participation-member-r3`)를 적용한 뒤의 운영 점검은 R3 `PRECHECK.sql`로 한다.** R3가 회원 목록 함수와 알림 종류를 바꾸므로 이 PRECHECK는 R3 뒤에 `partial`로 나오는 것이 정상이다.
되돌리기는 R3 → 이것 차례. 이 ROLLBACK은 옛 목록(15종) 밖 알림(R2·R3 종류)이 하나라도 남아 있으면 알림 종류 목록을 넓힌 채로 두고 나머지만 되돌린다.
**R3 알림이 쌓인 뒤 R3와 이것을 둘 다 되돌렸다면, 다시 적용하기 전에 Claude-master에 알린다.** 그 상태는 알림 종류가 18개라 이 APPLY가 "알림 종류 목록이 예상과 다릅니다"로 멈춘다(자동 다시 적용 불가, 멈춤은 정상이고 DB는 바뀌지 않음).

**서버(이 diff)는 DB보다 먼저 배포하지 않는다.** 서버는 참여 DB 함수를 부르기 전마다 `participation_live_enabled()`를 확인하는데, 이 함수가 없으면 "지금은 처리할 수 없습니다"(NOT_CONFIGURED)로 닫힌다. 환경 변수가 꺼져 있는 동안에는 어차피 503이라 영향은 없지만, DB 먼저가 원칙이다.

## 실거래 켜짐 = 환경 변수 on 그리고 DB 스위치 on

| 스위치 | 어디서 | 켜기 | 끄기 |
|---|---|---|---|
| 환경 변수 `TRANSACTIONS_ENABLED` | Vercel Production(서버 전용, NEXT_PUBLIC 아님) | 정확히 `on` + Redeploy(코드 변경 없음) | 값 지우기·`off` + Redeploy |
| DB 스위치 `participation_live_switch` | 승인 관리자 함수 `participation_admin_set_live_switch`(사유 필수·감사·주인님 알림) | 관리자 함수 | **관리자 함수만으로 바로(배포 없음)** |

- 환경 변수가 꺼져 있으면 서버는 DB를 부르지 않고 503(로그인·입력도 안 봄). 환경 변수가 켜져 있어도 DB 스위치가 꺼져 있으면 DB 함수를 부르기 전에 503.
- 스위치·계좌를 관리하는 관리자 함수 다섯 개는 두 스위치가 꺼져 있어도 동작한다(켜기 전에 계좌를 넣고, 꺼진 상태에서 다시 켜야 하므로). DB 함수가 승인 관리자를 다시 확인한다.
- 사고가 나면: 관리자 화면(또는 SQL 편집기에서 관리자 번호로 `select public.participation_admin_set_live_switch('<관리자 번호>', false, '사유')`)으로 DB 스위치를 끈다. 다음 요청부터 바로 멈춘다.
- `GET /api/status`의 `transactionsEnabled`는 환경 변수만 보여 준다(DB 스위치는 관리자 화면에서 본다).

## 켜기 직전 점검표(위에서부터 차례로, 하나라도 아니면 켜지 않음)

| 순서 | 확인할 것 | 어떻게 | 막는가 |
|---|---|---|---|
| 1 | 운영 DB: F03~F05·R5·관리자 목록·0원 수정·이것 모두 적용 | 각 PRECHECK `applied_ok = true`(F03~F05는 R5 뒤 partial이 정상, 그쪽 README) | 막음 |
| 2 | 운영 DB: Backend R3(`participation-member-r3`) 적용 | 그쪽 PRECHECK `applied_ok = true`(보낸 뒤 취소 막기·"권" 문장·회원용 반려 문장·회원 환불 계좌). 환불 계좌 암호화 키 `DISTRIBUTION_TOKEN_KEY`가 Vercel Production에 있는지 이름만 확인 | 막음 |
| 3 | 참여 정책 값이 채워져 있음 | `select policy_version, payment_method, payment_order, shortfall_action from public.participation_policy` 모두 값 있음, 화면 정책 버전과 같음 | 막음(비면 신청이 POLICY_PENDING) |
| 4 | 입금 계좌: 사용 중인 기본 계좌 1개 | 관리자 화면에서 입력(Front 일감) 또는 관리자 함수. 확인: `select count(*) from public.participation_bank_accounts where is_default and active` = 1. **실제 계좌 값은 저장소·문서·메시지에 적지 않는다** | 막음 |
| 5 | 회원 화면(신청 단추·내 신청·입금 계좌 표시·입금했어요·취소) 배포 | Front 일감. API 아래 | 막음 |
| 6 | 회원 화면 시안 02의 고칠 것이 반영됐는지 확인 | Design 시안 결과(DESIGN-MEMBER-PARTICIPATION-PROTO) 고칠 것 목록과 실제 화면 대조, 환불 계좌 적는 칸 포함 | 막음 |
| 7 | 관리자 화면에 DB 스위치·계좌 관리 칸 | Front 일감(함수: getLiveSwitch·setLiveSwitch·listBankAccounts·saveBankAccount·setCampaignAccount) | 막음(즉시 끄기를 화면에서 할 수 있어야 함) |
| 8 | `NEXT_PUBLIC_SITE_URL`이 실제 공식 주소 | 같은 사이트 출처 검사에 쓴다. 다르면 모든 쓰기가 403 | 막음 |
| 9 | 시험 캠페인 하나(direct·approved·가격·일정·입금 기한) | 관리자 화면, 실제 책이 아니면 제목에 "시험" | 막음 |
| 10 | 알림 메일 없음을 회원 화면에 안내 | 발송기는 도메인 연결 뒤. 대기열에만 쌓임 | 안 막음(안내 필요) |
| 11 | 만료 정리 배치 | 없어도 신청·입금 알림·입금 확인 때 그 캠페인을 먼저 정리해 수량은 맞다. 남은 수량 표시를 빨리 맞추려면 하루 한 번 `participation_expire_due` 호출 경로(CRON_SECRET) 추가 권장 | 안 막음 |
| 12 | Vercel Production `TRANSACTIONS_ENABLED=on` → Redeploy → `/api/status` true | 주인님(또는 승인된 운영 담당). 비밀값 아님. DB 스위치는 아직 꺼짐이라 열리지 않음 | — |
| 13 | 관리자 화면에서 DB 스위치 켜기(사유: 시험 개시) | 감사·알림 쌓임 확인 | — |
| 14 | 주인님 계정으로 끝까지 한 번: 신청 → 계좌 보임 → 입금했어요 → 관리자 입금 확인(1원 이상) → 취소 요청 → 환불 계좌 적기(R3) → 관리자 환불 계좌 보기 → 환불 시작·완료 → 환불 계좌가 지워졌는지 확인 | 각 단계 화면·관리자 목록 숫자. 이상하면 **DB 스위치를 바로 끔** | — |

## API(회원, 쿠키 로그인)

| 경로 | 본문 / 응답 |
|---|---|
| POST /api/participations | `{ campaign_id, quantity, idempotency_key(16~128자 영문·숫자·_-), policy_version }` → 201 새 신청, 200 같은 요청 번호 다시(replay). `{ ok, replay, message, order }` |
| POST /api/participations/:id/cancel | `{ expected_version, reason? }` → 200 |
| POST /api/participations/:id/payment-report | `{ expected_version, member_note?(200자) }` → 200 |
| GET /api/me/participations | 200 `{ ok, items }`(최근 200건) |
| GET /api/me/participations/:id | 200 `{ ok, item }`, 남의 주문·없는 주문 403 |

- 행 칸: 책·수량·금액·네 상태·display_status·기한·받은 돈·마지막 입금 알림·환불·can_cancel·can_report_payment·**payment_account**(진행 중이고 입금 전·입금 알림인 주문만 `{ bank_name, account_number, holder_name }`, 그 밖은 null. 캠페인 계좌가 있으면 그것, 없으면 기본 계좌. 사용 중인 계좌만).
- 실패: `{ ok: false, error: { code, message }, order?, detail? }`. 401 로그인, 403 권한·출처, 409 충돌·매진, 422 입력, 503 꺼짐(환경 변수 또는 DB 스위치).
- 쓰기는 같은 사이트 화면에서만(Origin·Sec-Fetch-Site 검사), `Content-Type: application/json`, 4KB까지. 회원 번호는 세션에서만.

## 입금 계좌 규칙

- 표는 RLS 켜짐, anon·authenticated·service_role 직접 권한 없음(함수로만). 캠페인 열 `payment_account_id`는 회원·손님 열 권한 목록에 없음.
- 계좌번호: 숫자와 하이픈 6~40자(빈칸은 빼고 저장, 하이픈 두 개 연속 금지). 은행·예금주 1~40자.
- 기본 계좌는 하나만(새 기본을 정하면 이전 기본은 풀림), 기본 계좌는 사용 중이어야 함.
- 진행 중(모집 예정·모집 중) 캠페인이 쓰는 계좌는 끌 수 없음(CONFLICT) → 캠페인 계좌를 먼저 바꿈.
- 만들기·바꾸기·캠페인 계좌 바꾸기마다: 사유 필수, 감사 기록(`bank_account.create`·`bank_account.change`·`campaign.payment_account`, 계좌번호는 끝 네 자리와 바뀜 여부만), 관리자 알림 `admin.bank_account_changed`(끝 네 자리만).
- 같은 값으로 다시 저장하면 바꾸지 않고 "바뀐 내용이 없습니다"(replay), 기록도 안 늘어남.
