# STRAVA-ADMIN 운영 준비물

migration `20261209250000_strava_admin.sql`(Strava 관리자 전용 연동 1단계)을 운영 DB에 올리고 되돌리는 순서입니다.

## 들어가는 것
- 키 저장소 provider 목록에 `strava_client_id`, `strava_client_secret` 두 칸을 더합니다(옛 16개 → 18개).
- private 표 셋을 만듭니다: `strava_connection`(한 줄), `strava_activities`, `strava_webhook_events`. 셋 다 RLS를 켜고 직접 권한이 없습니다.
- public 함수 15개를 만듭니다(`strava_admin_*` 3개, `strava_service_*` 12개). 모두 service_role만 실행합니다.
- 공개 훈련 함수와 직접 입력 표는 건드리지 않습니다.

## 순서
1. `PRECHECK.sql` 실행 → `state = before`, `ok_to_apply = true`인지 확인합니다. 아니면 멈추고 보고합니다.
2. `APPLY.sql` 실행(한 트랜잭션). migration 머리의 멈춤 조건(표가 이미 있음, provider 목록이 옛 16개가 아님)에 걸리면 아무것도 바뀌지 않습니다.
3. `PRECHECK.sql` 다시 실행 → `state = after`, `applied_ok = true`(함수 15개, service_role 실행 15, 회원과 anon 실행 0, 표 직접 권한 0)를 확인합니다.
4. 배포 뒤 관리자 키 화면에서 Strava client ID와 secret을 주인님이 직접 넣습니다(담당자는 값을 보지 않습니다).
5. Vercel 환경값 `CRON_SECRET`은 기존 값을 그대로 씁니다. 매일 정리 cron은 `vercel.json`에 `15 19 * * *`(한국 시각 04:15)로 들어 있습니다.

## 되돌리기
- 먼저 관리자 화면에서 "연결 끊기"를 눌러 Strava 쪽 허락을 철회하는 것이 좋습니다(ROLLBACK은 로컬 표만 지웁니다).
- 관리자 키 화면에서 Strava 키 두 개를 지운 뒤 `ROLLBACK.sql`을 실행합니다. 키가 남아 있으면 멈춥니다.
- 적용한 판이 아니면(표가 없거나 provider 목록이 18개가 아님) 멈춥니다.

## 시험
`tests/db/strava-admin.dbtest.ts`의 "14 운영 준비물 왕복"이 before → APPLY → after(새로 만든 DB와 같음) → 다시 APPLY 멈춤 → ROLLBACK → 적용 전과 같음 → 다시 ROLLBACK 멈춤을 확인합니다.
