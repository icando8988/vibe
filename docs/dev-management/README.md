# 개발 문서 관리 — 설치·원본 안내

운영 기준: [개발문서관리-운영지침.md](개발문서관리-운영지침.md)(주인님 제공 원문, 구현·검수 기준).
관리 화면: `/admin/dev-docs`. 관리자 첫 화면(`/admin`)의 「개발 문서 관리」 카드에서 들어간다.

## 메뉴와 주소

| 순서 | 메뉴 | 주소 | 읽는 원본 |
|---|---|---|---|
| 1 | 한눈에 보기 | `/admin/dev-docs` | 작업·요청 원본에서 바로 집계한다(목록과 같은 원본) |
| 2 | 개발 진행 중 | `/admin/dev-docs/in-progress` | 작업 원본에서 진행 중·차단·검수 대기 |
| 3 | 개발완료 | `/admin/dev-docs/done` | 작업 원본에서 완료. 배포 상태는 별도 필드 |
| 4 | 개발승인 대기중 | `/admin/dev-docs/approval` | 작업 원본(승인 대기)과 요청 원본(승인 요청) |
| 5 | 개발 예정 | `/admin/dev-docs/planned` | 작업 원본에서 예정 |
| 6 | 관리자 실행요청 | `/admin/dev-docs/requests`, 상세 `/requests/<요청 ID>` | 요청 원본과 처리 기록 |
| 7 | 지침 관리 | `/admin/dev-docs/guidelines`, 원문 `?doc=<문서 ID>` | 저장소 문서와 색인(`guidelines-index.json`) |

- 작업 상세는 `/admin/dev-docs/tasks/<작업 ID>`다.
- 목록·상세·요청이 같은 작업 ID를 쓰고, 서로 링크로 오간다.
- 읽기 API는 `/api/admin/dev-docs[/tasks|requests|guidelines[/<ID>]]`다. 화면과 같은 권한 판정을 거친다.

## 항목별 기준 원본

| 항목 | 기준 원본 | 비고 |
|---|---|---|
| 작업·요청·처리 기록 | Supabase `dev_tasks`·`dev_requests`·`dev_events`(마이그레이션 `supabase/migrations/20261129120000_dev_docs.sql`) | 쓰기는 RPC `dev_docs_commit` 하나로만 한다. 버전 확인·멱등 키·기록이 한 트랜잭션에 들어간다 |
| 프로젝트·역할·프로그램 | `docs/dev-management/project.json` → `init`으로 `dev_projects`에 등록 | 실제 역할은 `TEAM_CURRENT.md`, 프로그램은 마스터 플랜 §6·§25에서 가져왔다 |
| 지침 원문 | 저장소 파일. 노출 목록은 `guidelines-index.json`, 허용 루트는 `src/server/dev-docs/guidelines.ts` | 원문 버전은 SHA-256이고, 수정안의 기준이 된다 |
| 기존 기록 | `handoff/workspace/.ai/tasks`·`results`, Orca 메시지 | 과거 이력으로 보존한다. 새 작업 상태는 위 원본에 기록한다 |

## 처음 등록 (관리자 혼자 운영해도 됨)

1. `project.json`의 역할·프로그램을 확인한다.
2. 운영 DB를 쓰는 경우, 마이그레이션을 적용한다. 운영 DB 변경이므로 주인님 승인 뒤 Master가 배포 순서에 따라 적용한다.
3. 등록 명령을 실행한다.
   - 운영: `DEV_DOCS_STORE=supabase node scripts/dev-docs.mjs init --member <관리자 auth user id>`
   - 로컬: `node scripts/dev-docs.mjs init --member local-admin`
4. 화면을 새로고침한다. 등록 전에는 화면에 「등록된 프로젝트가 없습니다」 안내가 나온다.

## 담당 세션 CLI (`scripts/dev-docs.mjs`)

- 승인 목록과 관리자 실행요청 목록은 같은 요청을 표시한다. 화면의 **승인하고 CLI에 전달**을 누르면 해당 작업의 승인과 담당 작업함 등록이 함께 기록된다.
- `inbox --role <역할> [--watch]`: 선행 작업을 마친 승인 건과 배정된 실행 요청을 조회한다. `--watch`는 기존 담당 터미널에서 15초 간격으로 새 항목을 출력한다.
- `start-approved <작업 ID> --as <역할>`: 담당자의 승인 작업을 착수 상태로 기록한다.
- `requests --role <역할> --status open`: 내 역할에 온 요청 조회
- `claim <요청 ID> --as <역할>`: 맡기. 다른 세션이 먼저 맡았으면 거절된다
- `complete <요청 ID> --as <역할> --evidence "<커밋·로그·확인 화면>"`: 완료 기록
- 지침 관리에서 **수정**으로 원문을 편집하고 저장하면 담당자에게 수정안이 전달된다.
- `proposal-apply <요청 ID> --as <역할> [--evidence …]`: 지침 수정안 반영
  - 원문 해시가 기준과 다르면 덮어쓰지 않고 「충돌」로 남긴다(종료 코드 2).
  - 반영되면 파일이 바뀐다. 커밋은 각 팀의 기존 절차를 따른다.
- `tasks`, `task-add`, `task-move <ID> --to <상태>`, `deploy <ID> --state <상태> --ref <식별자>`
- 같은 명령을 다시 실행해도 처리 키가 같아 기록이 중복되지 않는다.

## 운영 연결 설정 (값은 기록하지 않음)

| 설정 이름 | 쓰는 곳 | 권한 범위 |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | 화면·API(사용자 세션) | RLS가 관리자+구성원 읽기만 허용한다. 쓰기는 `dev_docs_commit`에서 다시 확인한다 |
| `SUPABASE_SECRET_KEY` | CLI(`DEV_DOCS_STORE=supabase`) | service_role. 담당 세션의 등록·처리 기록용이다. 비밀 저장소에서만 관리한다 |
| `DEV_DOCS_LOCAL=1`, `DEV_DOCS_LOCAL_VIEWER` | 로컬 `next dev` 시험 전용 | `NODE_ENV=development`일 때만 동작한다. 생산 빌드에서는 열리지 않는다 |
| `DEV_DOCS_LOCAL_STORE` | 로컬 파일 원본 위치 | 기본값은 `~/.vibe-dev-docs/store.json`(저장소 밖) |

- 운영에서 지침 원문을 읽으려면 배포 번들에 문서 파일이 들어가야 한다.
  - 대상: `docs/dev-management/**`, `AGENTS.md`, 색인에 있는 `handoff/…`·`harness/…` 문서
  - 방법: `next.config.ts`의 `outputFileTracingIncludes`에 추가하고, 색인 대상 문서를 git에 추적한다.
  - 그 전까지 운영의 지침 탭은 「원본을 불러오지 못했습니다」로 표시된다(빈 목록과 구분).
