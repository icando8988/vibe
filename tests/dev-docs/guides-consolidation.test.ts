/**
 * BE-DEV-DOCS-CONSOLIDATE — 개발 지침 정본(docs/dev-management/guides) 통합 확인.
 * 주인님 지시(12-06): "중복되는 내용이 있으면 하나로 정리하고 문서별로 정리해서 관리 자페이지에서도 볼수 있도록 연동해".
 * - 색인의 모든 문서가 실제로 있고 관리자 화면 허용 루트 안에 있다
 * - 진입 파일 네 개에 최우선 규칙 네 줄과 정본 경로가 있다
 * - 대표 규칙 표지어는 정본 한 곳에만 있다(중복 재발 방지)
 * - 옛 AI_TEAM_RULES 대응표가 1~28항을 모두 가리키고, 가리키는 문서가 있다
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const index = JSON.parse(read("docs/dev-management/guidelines-index.json")) as {
  entries: { id: string; path: string; level: string; owner: string }[];
};
const GUIDES = [
  "README.md",
  "01-공통-원칙.md",
  "02-팀과-역할.md",
  "03-작업-흐름.md",
  "04-보고-형식.md",
  "05-검증과-배포-구분.md",
  "06-관리자-결정과-요청.md",
].map((f) => `docs/dev-management/guides/${f}`);
const ENTRY_FILES = ["CLAUDE.md", "AGENTS.md", "handoff/workspace/CLAUDE.md", "handoff/workspace/AGENTS.md"];
const TOP_RULES = [
  "## 최우선 규칙",
  "- 모든 출력(진행 문구·도구 설명·보고 포함)은 한국어로 쓴다. 영어로 나갔으면 바로 한국어로 다시 정리한다.",
  '- 프로젝트 소유자는 "주인님"이라고 부른다.',
  "- 비밀값·비밀번호·API 키·실제 .env는 읽지도 쓰지도 않는다.",
  "- 다른 담당의 변경을 덮어쓰지 않고 보존한다.",
];

describe("지침 정본 색인", () => {
  it("정본 일곱 문서와 Tester 역할이 색인에 있고, 옛 CLAUDE_CODE 템플릿은 빠졌다", () => {
    const paths = index.entries.map((e) => e.path);
    for (const g of GUIDES) expect(paths).toContain(g);
    expect(paths).toContain("handoff/workspace/.ai/roles/CLAUDE_TESTER.md");
    expect(paths).not.toContain("handoff/workspace/.ai/roles/CLAUDE_CODE.md");
    expect(new Set(index.entries.map((e) => e.id)).size).toBe(index.entries.length);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("색인의 모든 문서가 실제로 있고 관리자 화면 허용 루트 안에 있다", async () => {
    const { ALLOWED_DOC_ROOTS } = (await import("@/server/dev-docs/guidelines")) as { ALLOWED_DOC_ROOTS: readonly string[] };
    for (const e of index.entries) {
      expect(existsSync(join(ROOT, e.path)), e.path).toBe(true);
      expect(
        ALLOWED_DOC_ROOTS.some((r) => (r.endsWith("/") ? e.path.startsWith(r) : e.path === r)),
        e.path,
      ).toBe(true);
    }
  });
});

describe("진입 파일", () => {
  it.each(ENTRY_FILES)("%s: 최우선 규칙 네 줄과 정본 경로가 있다", (file) => {
    const src = read(file);
    let at = -1;
    for (const line of TOP_RULES) {
      const next = src.indexOf(line, at + 1);
      expect(next, line).toBeGreaterThan(at);
      at = next;
    }
    expect(src).toContain("docs/dev-management/guides/README.md");
    expect(src).not.toContain("Git 저장소 아님");
  });

  it("AGENTS.md의 Next.js 자동 블록을 그대로 둔다", () => {
    const src = read("AGENTS.md");
    expect(src).toMatch(/<!-- BEGIN:nextjs-agent-rules -->[\s\S]+<!-- END:nextjs-agent-rules -->/);
  });
});

describe("중복 재발 방지", () => {
  // 대표 규칙 표지어 → 그 규칙을 쓰는 정본 한 곳
  const MARKERS: [string, string][] = [
    ["동그라미 숫자", "docs/dev-management/guides/04-보고-형식.md"],
    ["75칸", "docs/dev-management/guides/04-보고-형식.md"],
    ["건너뛴 시험은 통과로 세지 않는다", "docs/dev-management/guides/05-검증과-배포-구분.md"],
    ["`cut -c`", "docs/dev-management/guides/05-검증과-배포-구분.md"],
    ["Submaster에게 지시를 요청한다", "docs/dev-management/guides/03-작업-흐름.md"],
  ];
  const scanned = [...new Set([...index.entries.map((e) => e.path), ...GUIDES])];

  it.each(MARKERS)("'%s'는 %s 한 곳에만 있다", (marker, owner) => {
    const hits = scanned.filter((p) => read(p).includes(marker));
    expect(hits).toEqual([owner]);
  });
});

describe("옛 AI_TEAM_RULES 대응표", () => {
  const src = read("handoff/workspace/AI_TEAM_RULES.md");

  it("1~28항이 한 줄씩 있고 각 줄이 정본 문서를 가리킨다", () => {
    for (let n = 1; n <= 28; n++) {
      const row = src.split("\n").find((l) => l.startsWith(`| ${n} |`));
      expect(row, `${n}항`).toBeDefined();
      expect(row).toMatch(/docs\/dev-management\/guides\/0[1-6]-[^)]+\.md/);
    }
  });

  it("대응표와 정본의 상대 링크가 모두 실제 파일을 가리킨다", () => {
    const files = ["handoff/workspace/AI_TEAM_RULES.md", ...GUIDES, "handoff/workspace/.ai/roles/CLAUDE_TESTER.md"];
    for (const f of files) {
      for (const m of read(f).matchAll(/\]\(([^)#\s]+\.md)(?:#[^)]*)?\)/g)) {
        const target = normalize(join(dirname(join(ROOT, f)), m[1]!));
        expect(existsSync(target), `${f} → ${m[1]}`).toBe(true);
      }
    }
  });
});
