# TRAINING-AUTO-PUBLISH 운영 준비물

migration `20261211120000_training_auto_publish.sql`(훈련 기록 저장 즉시 홈 공개)을 운영 DB에 올리고 되돌리는 순서입니다.
근거: 주인님 결정 2026-12-11 "필요 없는 기능이야", "그냥 홈에 노출하면 그만이니", "필요하면 직접 수정하면 될일이고", "바로 홈페이지에 공개해".

## 바뀌는 것(함수 두 개, 표·공개 함수 변경 0)
- `private.training_create_pending`: 대기본을 만든 즉시 승인본으로 바꿉니다. 입력·고치기·지우기·시작일 저장이 모두 이 함수를 거치므로 저장하면 바로 홈 카드가 바뀝니다.
- `public.training_admin_set_entry`: 공개된 값을 고칠 때 사유를 요구하던 조건(REASON_REQUIRED)만 뺍니다.
- 적용 때 한 번(끝나면 대기본 0):
  - 공개본이 있으면 공개본은 상태와 값 그대로 두고, 남은 대기본은 지우지 않고 superseded로 이력에 남깁니다(결정자 = 그 대기본을 만든 관리자).
  - 공개본이 없고 기록이 있으면 지금 기록으로 한 번 공개합니다(승인자 = 마지막 입력자, 남은 대기본은 superseded).
  - 기록이 없으면 아무것도 안 합니다. 다시 실행해도 바뀌는 것이 없습니다.
- 그대로인 것: 공개 함수 `training_public_snapshot`과 공개 7개 필드, 기록 표와 이력, 권한, 승인·반려·공개 중단 함수(화면에서만 뺌). Strava 기록은 공개 재료가 아닙니다.

## 순서
1. `PRECHECK.sql` 실행 → `state = before`, `ok_to_apply = true`. 아니면 멈추고 보고합니다. `entries`, `approved`, `pending` 숫자를 적어 둡니다.
2. `APPLY.sql` 실행(한 트랜잭션, 적용 전 상태가 아니면 멈춤).
3. `PRECHECK.sql` 다시 실행 → `state = after`, `applied_ok = true`(대기본 0, 기록이 있으면 공개본 1).
4. 앱 배포(관리자 화면에서 승인 칸 제거). DB를 먼저 적용해도 옛 화면의 승인 단추는 대기본이 없어 보이지 않습니다.
5. 배포 뒤 확인: 관리자 화면에 기록 하나를 저장 → 홈 새로 고침 → 훈련 카드에 누적 거리가 나오는지 봅니다.
   anon 공개 값 확인: `select public.training_public_snapshot();`(7개 칸만, 사유·입력자 없음).

## 되돌리기
- `ROLLBACK.sql`: 두 함수를 앞 판 본문으로 되돌립니다(적용한 판이 아니면 멈춤). 데이터는 그대로이고 지금 공개본은 홈에 남습니다.
- 앱도 되돌릴 때는 앞 배포로 돌립니다(승인 칸 다시 보임).

## 시험
`tests/db/training-auto-publish.dbtest.ts`: 저장 즉시 공개, 사유 없는 고치기, 시작일 반영, 공개 값에 사유·입력자·Strava 없음, 권한, 적용 때 한 번, 운영 묶음 왕복(before → APPLY → after → 다시 APPLY 멈춤 → ROLLBACK → before → 다시 ROLLBACK 멈춤).
