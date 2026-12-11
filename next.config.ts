import type { NextConfig } from "next";

// 개인/운영 데이터가 생길 경로는 공유 캐시에 저장되지 않도록 명시한다.
const privateNoStore = [
  { key: "Cache-Control", value: "private, no-store, max-age=0" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

// 개발 문서 관리 지침 원문: 실행 시점에 fs로 읽으므로(src/server/dev-docs/guidelines.ts) 배포 묶음에 명시적으로 넣는다.
// docs/dev-management/guidelines-index.json 색인과 그 색인이 가리키는 파일만 넣는다(handoff·harness 디렉터리 전체 금지).
// 색인을 바꾸면 이 목록도 함께 바꾼다(tests/dev-docs/tracing-config.test.ts가 일치를 확인한다).
const DEV_DOCS_TRACED_FILES = [
  "./docs/dev-management/guidelines-index.json",
  "./docs/dev-management/guides/README.md",
  "./docs/dev-management/guides/01-공통-원칙.md",
  "./docs/dev-management/guides/03-작업-흐름.md",
  "./docs/dev-management/guides/04-보고-형식.md",
  "./docs/dev-management/guides/05-검증과-배포-구분.md",
  "./docs/dev-management/guides/06-관리자-결정과-요청.md",
  "./docs/dev-management/개발문서관리-운영지침.md",
  "./handoff/workspace/AI_TEAM_RULES.md",
  "./AGENTS.md",
  "./CLAUDE.md",
  "./docs/dev-management/guides/02-팀과-역할.md",
  "./harness/PROTOCOL.md",
  "./harness/VIBE.md",
  "./handoff/workspace/.ai/TEAM_CURRENT.md",
  "./docs/dev-management/README.md",
  "./handoff/workspace/.ai/roles/CODEX_MASTER.md",
  "./handoff/workspace/.ai/roles/CLAUDE_DESIGN.md",
  "./handoff/workspace/.ai/roles/CLAUDE_FRONT.md",
  "./handoff/workspace/.ai/roles/CLAUDE_BACKEND.md",
  "./handoff/workspace/.ai/roles/CLAUDE_TESTER.md",
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  outputFileTracingIncludes: {
    "/admin/dev-docs": DEV_DOCS_TRACED_FILES,
    "/admin/dev-docs/**": DEV_DOCS_TRACED_FILES,
    "/api/admin/dev-docs/**": DEV_DOCS_TRACED_FILES,
    "/api/admin/automation/tistory/extension-download": ["./extension-downloads/tistory-auto-blog-extension-latest.zip"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
      { source: "/me/:path*", headers: privateNoStore },
      { source: "/me", headers: privateNoStore },
      { source: "/admin/:path*", headers: privateNoStore },
      { source: "/admin", headers: privateNoStore },
      { source: "/login", headers: privateNoStore },
      { source: "/login/:path*", headers: privateNoStore },
      { source: "/auth/:path*", headers: privateNoStore },
      { source: "/api/:path*", headers: privateNoStore },
      // Threads 실발행 진입점: runner가 정한 no-referrer를 전역 strict-origin-when-cross-origin이 덮지 않게 뒤에 둔다.
      // 캐시 헤더는 위 /api/:path* 규칙이 그대로 담당한다.
      { source: "/api/distribution/live/threads/run", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
      // OAuth 시작·callback: 인증 code·state가 쿼리에 실린 주소가 Referer로 새지 않게 한다.
      // 같은 키는 뒤 항목이 앞 항목을 덮으므로 전역 strict-origin-when-cross-origin보다 뒤에 둔다(DRYRUN-EXEC-020).
      { source: "/api/distribution/oauth/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
    ];
  },
};

export default nextConfig;
