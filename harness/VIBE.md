# VIBE 하네스 적용

마스터 플랜은 [기존 개발·운영 계획](../handoff/workspace/docs/MASTER_EXECUTION_PLAN_20261117.md)이다. [공통 규칙](reference/AGENTS.md), [Master 역할](roles/MASTER.md), [실행기 요구사항](RUNNER_REQUIREMENTS.md), [인수 시나리오](SCENARIO_ACCEPTANCE.md)를 이 저장소에서 적용한다. 원본 ZIP의 공통 진입 파일은 `reference/`에 보존했다.

## 현재 운영

| 역할 | 실제 담당 | 범위 |
| --- | --- | --- |
| Master·통합 | CX-MASTER-01, 기존 Codex | 우선순위·배정·통합·운영·최종 판정 |
| 설계·UI | CC-DESIGN-01, 기존 Claude Design | 사용자 지시에 따라 AGY 디자인 역할 수행. 지정 디자인 파일과 브라우저 검토 |
| Front | CC-FRONT-01, 기존 Claude Front | 화면 동작·사용자 흐름. 배정의 허용 경로 |
| Backend | CC-BACKEND-01, 기존 Claude Backend | 관리자 기능·서버·API·DB 계약. 배정의 허용 경로 |
| 독립 검수 | CC-TESTER-01, 기존 Claude Tester | 동작·디버깅·독립 검수. 빌드·배포는 Master |

실제 Git 루트는 `D:\VIBE\vibe-github`다. Orca Run은 `run_d276924d01cf`이며 핸들은 재시작 때 바뀔 수 있으므로 매회 `orca terminal list`로 확인한다. 역할 프롬프트의 예시 역할·worktree를 자동 생성하지 않는다. 공통 파일과 단일 공유 작업공간의 쓰기 점유는 Master가 조정한다. 기존 승인 내 로컬 구현·검증은 진행하고, 생산 배포·비용·외부 발송과 계정 조작은 기존 승인 범위를 대조한다.

## 중앙 기록과 재개

이 PC의 `D:\AIMaster-Control\VIBE`를 중앙 경로로 사용한다. Orca는 알림·배정·결과 전달의 실제 채널이다. Controller는 로컬 `inbox/`에 접수된 구조화 사건을 순서대로 기록하고 상태·체크포인트를 만든다. 실행기 자체는 Orca 수신함을 소비하거나 작업자를 자동 재배정하지 않는다. Master가 수신 즉시 기존 Orca로 판단·배정하고 식별자와 판정을 중앙 기록에 남긴다.

```powershell
node harness/controller.mjs run
node harness/controller.mjs status
node harness/controller.mjs collect <현재-Master-터미널-핸들>
node harness/controller.mjs record CMD-VIBE-20261120-01 ADMIN_RECEIVED
node harness/controller.mjs record msg_012345abcdef RESULT_RECEIVED task_012345abcdef ctx_012345abcdef handoff/workspace/.ai/results/example.md
node harness/controller.mjs record evt_new_revision_01 ASSIGNED VIBE-HARNESS-001 RUN-LOCAL-02 - 2 2
```

`record`의 접수 성공과 원장 반영은 각각 확인한다. 같은 사건 ID를 재전송해도 원장은 한 번만 반영한다. 사건에는 식별자와 파일 참조를 넣고 지시·출력 원문은 넣지 않는다. 상세 결정과 증거는 기존 공식 문서의 민감정보 제거 기록으로 참조한다. `STATUS.md`, `STATE.json`, `checkpoints/latest.json`, `master.log`, `events.jsonl`은 Controller의 산출물이다. 재개 때 [RESUME_MASTER](RESUME_MASTER.txt)를 따르고 현재 Orca 실행 및 Git 변경과 대조한다.

`collect`는 기존 Orca 알림이 왔을 때 Master가 한 번 실행한다. `--peek`로 읽음 상태를 바꾸지 않으며 출력과 원장에는 메시지 ID만 남는다. Master는 기존 `check`로 실제 수신 처리와 본문 검토를 한다. 이미 처리한 알림은 `record`로 ID를 입력할 수 있다.

최초 설치를 다른 사용자 세션에서 재현할 때는 `powershell.exe -NoProfile -File harness/install-controller.ps1 -UserStartup -Start`를 사용한다. 같은 단축키가 있으면 설치를 중단한다. 기록기 상태와 실제 프로세스로 시작 여부를 확인한다.

작업자 답변 수신 후 Master가 다음 작업을 배정하는 흐름을 우선 사용한다. 상시 재호출, 다른 PC 승계, 운영 앱 검증까지는 각각 실제 연결과 인수 증거가 필요하다.

## 2026-11-20 최초 실행과 복구 검증

- 사용자 지시 `CMD-VIBE-20261120-01` · 기존 VIBE 팀에 하네스 프롬프트와 지속 기록을 적용했다. 가이드와 ZIP 34개 본문이 일치한다. `AGENTS.md`와 `CLAUDE.md`에는 적용 경로를 추가했다. 기준 Git은 `release/home-public-feed`의 `1a69145`다.
- 실행 환경 · 이 PC에 Orca 1.4.263, Codex CLI 0.170.0, Claude Code 2.1.329, Node 26.13.1이 있다. Orca에서 기존 Master·Claude Design·Front·Backend·Tester를 실제 확인했다. Antigravity 별도 호출 및 다른 PC 승계는 미연결이다. 비대화형 독립 호출은 실행하지 않았다.
- 최초 작업 `VIBE-HARNESS-001` · Master, 시도 `RUN-LOCAL-01`, 계획·배정 `r1`. 허용 범위는 `harness/`, 진입 지침·팀 등록부·운영 기록과 별도 중앙 경로다. 독립 검수는 기존 Tester의 후속 확인으로 남긴다. 인수 조건은 수신·중복 방지, 단일 작성자, 중단 후 재개, 기존 역할 연결이다.
- Windows 예약 작업 등록은 `0x80070005`를 반환했다. 현재 사용자 Startup의 `VIBE Harness Controller.lnk`와 별도 PowerShell Supervisor로 시작했다. 현재 세션에서 구동과 사건 수신을 확인했다. 로그인 시 실행 설정은 저장됐으며 실제 로그아웃 후 재로그인 시험은 남았다.
- 단일 작성자 시험 PASS · 두 번째 Controller는 `EADDRINUSE`. 강제 종료 복구 PASS · Supervisor가 5초 대기 후 새 Node로 재시작했고, 중단 사이에 입력한 사건을 기존 원장에 추가했다. 재시작 후 동일 ID 재입력은 1건만 남았다. 기존 Orca 및 앱 프로세스는 별도다.
- 다음 구현 범위 · Master가 승인한 READY 작업의 입력 계약, 작업자 수락 확인과 결과 조정, 기존 실행 확인 후 복구, 관리자 요청의 일괄 표시. 각 항목은 실제 Orca 연동과 장애 인수 시나리오를 거친 뒤 활성화한다.
