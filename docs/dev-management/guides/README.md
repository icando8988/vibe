# 개발 지침 정본 — 목차

이 폴더가 VIBE(작심천일) 개발 지침의 정본이다. 같은 규칙은 여기 한 곳에만 쓰고, 다른 문서는 이 폴더를 가리킨다. 관리자 화면 `/admin/dev-docs/guidelines`에서도 같은 원문을 본다.

## 읽는 순서

1. 자동 진입 파일: `CLAUDE.md`(Claude Code) 또는 `AGENTS.md`(Codex). 최우선 규칙 네 줄과 이 목차 경로만 있다.
2. 이 목차
3. [01 공통 원칙](01-공통-원칙.md) — 언어·호칭·지시 우선순위·승인 범위·보안
4. [02 팀과 역할](02-팀과-역할.md) — 역할 표·파일 소유 경계·현재 세션 확인
5. [03 작업 흐름](03-작업-흐름.md) — 시작 전 확인·배정·충돌 방지·전달·검수·완료 후 자율 진행
6. 자기 역할 파일(02의 역할 표에 경로)
7. 배정받은 작업과 관련 결과 문서
8. 보고할 때 [04 보고 형식](04-보고-형식.md), 검사·배포를 다룰 때 [05 검증과 배포 구분](05-검증과-배포-구분.md), 주인님 결정·승인이 걸리면 [06 관리자 결정과 요청](06-관리자-결정과-요청.md)

## 함께 쓰는 정본(경로 그대로)

| 문서 | 내용 |
|---|---|
| [harness/PROTOCOL.md](../../../harness/PROTOCOL.md) | 작업 상태 이름, 배정 버전, 관리자 지시·요청 상태, 권한 구분 |
| [harness/VIBE.md](../../../harness/VIBE.md) | 하네스 적용, 중앙 기록·재개 |
| [개발문서관리-운영지침](../개발문서관리-운영지침.md) | 관리자 화면 7메뉴와 작업·요청 기록 기준 |
| [README](../README.md) | 개발 문서 관리 설치·원본 안내 |

## 상태 문서(지침이 아니라 현재 상황)

| 문서 | 내용 |
|---|---|
| `handoff/workspace/.ai/TEAM_CURRENT.md` | 역할 등록과 세션 기록. 지금 터미널 번호는 `orca terminal list`로 확인한다 |
| `handoff/workspace/docs/MASTER_EXECUTION_PLAN_20261117.md` | 마스터 개발·운영 계획 |
| `handoff/workspace/.ai/decisions/` | 주인님 결정 기록 |
| `handoff/workspace/.ai/results/` | 작업 결과·검수 보고 |

## 이력 문서(읽기 참고, 새 규칙을 쓰지 않음)

`PROJECT_HANDOFF.md`(11-17 계정 이동 인계), `handoff/workspace/AI_TEAM_RULES.md`(옛 공통 지침 — 이제 항 번호 대응표), `handoff/workspace/.ai/PROJECT.md`·`TEAM.md`·`TRANSPORT.md`·`WORK_OWNERSHIP.md`·`CHANGELOG.md`, `handoff/workspace/.ai/roles/CLAUDE_CODE.md`·`CODEX_SUB_UI.md`(옛 역할 템플릿), `harness/reference/`·`harness/roles/`(하네스 원본 보존본, 고치지 않음).

`harness/START_MASTER.txt`·`START_WORKER.txt`가 가리키는 `harness/roles/*`·`RUNNER_REQUIREMENTS.md`는 저장소에 없고 공유 작업 폴더(D:/VIBE/vibe-github)에만 있다. 역할 파일은 [02](02-팀과-역할.md) 역할 표의 `handoff/workspace/.ai/roles/` 경로를 쓴다.

## 고치는 법

- 지침을 바꾸려면 이 폴더의 해당 문서 한 곳만 고친다. 같은 문장을 다른 문서에 다시 쓰지 않고 링크한다.
- 관리자 화면의 지침 수정안은 [개발문서관리-운영지침](../개발문서관리-운영지침.md) "지침 원문과 수정안" 절차를 따른다.
- 새 문서를 관리자 화면에 보이게 하려면 `docs/dev-management/guidelines-index.json`과 `next.config.ts`의 `DEV_DOCS_TRACED_FILES`를 함께 고친다(시험이 둘의 일치를 확인한다).
- 정본 문서는 Master(지금 Claude-IT12master)가 관리하고, 지휘처가 배정한 담당이 수정 diff를 낸다.
