# 프로젝트 진입 지침

## 최우선 규칙
- 모든 출력(진행 문구·도구 설명·보고 포함)은 한국어로 쓴다. 영어로 나갔으면 바로 한국어로 다시 정리한다.
- 프로젝트 소유자는 "주인님"이라고 부른다.
- 비밀값·비밀번호·API 키·실제 .env는 읽지도 쓰지도 않는다.
- 다른 담당의 변경을 덮어쓰지 않고 보존한다.

## 정본
지침 정본: `docs/dev-management/guides/README.md` (관리자 화면 `/admin/dev-docs/guidelines`에서도 같은 문서). 읽는 순서·역할·작업 흐름·보고 형식은 모두 정본을 따른다. 하네스 운영은 `harness/VIBE.md`·`harness/PROTOCOL.md`.

## 저장소
이 저장소 루트가 Next.js 앱이다. `handoff/workspace`는 옛 지침·계획·결과·원본 키트 보존본이라 앱의 타입검사·린트에서 제외한다. 개발 문서 관리: 작업 시작 전·작업 후·관리자 요청 처리 때 [개발 문서 관리 운영지침](docs/dev-management/개발문서관리-운영지침.md)과 [설치·원본 안내](docs/dev-management/README.md)를 읽고, 요청 조회·완료 기록은 `node scripts/dev-docs.mjs`로 한다(관리 화면 `/admin/dev-docs`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
