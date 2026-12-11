/**
 * BE-STRAVA-ADMIN 금지선 5·6·4(코드 쪽): Strava 값이 공개 화면·공개 API·홈 카드·발행 원문·AI·키트로 가는 길 0.
 * - src 안 모든 ts·tsx에서 주석을 뺀 코드에 "strava"가 나오는 파일은 허용 목록뿐이어야 한다.
 * - src/server/strava를 import(정적·동적·상대 경로)하는 곳도 허용 목록뿐.
 * - 직접 입력(훈련 관리자) 서버 코드·공개 훈련 피드는 Strava를 전혀 모른다.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const SRC = "src";
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx|mts|js|mjs)$/.test(n) ? [p] : [];
  });
const stripComments = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
// src 전체 읽기는 전체 시험 중에 5초를 넘길 수 있어 beforeAll(60초)에서 한 번만 읽어 둔다
let files: string[] = [];
const CODE = new Map<string, string>();
const code = (p: string) => CODE.get(p) ?? stripComments(readFileSync(p, "utf8"));
beforeAll(() => {
  files = walk(SRC).map((p) => relative(".", p).split(sep).join("/"));
  for (const f of files) CODE.set(f, stripComments(readFileSync(f, "utf8")));
}, 60_000);

/** Strava를 코드에서 다뤄도 되는 곳 */
const MENTION_OK = [
  /^src\/server\/strava\//,
  /^src\/app\/api\/admin\/strava\//,
  /^src\/app\/api\/strava\/webhook\//,
  /^src\/app\/admin\/training\//, // 3단계 화면(Front)
  /^src\/app\/admin\/home-content\/_view\/home-content-form\.tsx$/, // 홈 편집 안내 글 "Strava 기록의 하루 목표는 바뀌지 않습니다"(Master msg_300271cf86cd), Strava 모듈 import 없음
  /^src\/server\/distribution\/api-keys\/core\.ts$/, // 키 저장소 provider 이름(strava_client_id·secret)
  /^src\/app\/admin\/distribution\/connections\/api-key-model\.ts$/, // 관리자 키 화면 묶음
];
/**
 * HOME-STRAVA(12-11 주인님 공개 허락 "허락받았다니까"·"고급지고 럭셔리하게 정리해서 노출해"): 공개 홈 표시 부품 두 개만 예외.
 * 이 둘은 공개용으로 정리된 값을 받아 그리기만 한다. 서버 Strava 모듈·Supabase·fetch를 부르지 않는다(아래 시험).
 */
const PUBLIC_VIEW = ["src/components/home-strava.tsx", "src/components/project-home.tsx"];
/** 공개 표시 부품끼리 부를 수 있는 길(그 밖의 strava 경로 import는 여전히 막는다) */
const PUBLIC_VIEW_IMPORT: Readonly<Record<string, readonly string[]>> = { "src/components/project-home.tsx": ["./home-strava"] };
/**
 * HOME-STRAVA 공개 읽기(Claude-back, 계약 r2): 공개 함수 strava_public_snapshot 한 곳만 공개 키로 부르는 파일과 홈 연결.
 * 서버 Strava 모듈(토큰·키)은 부르지 않는다. service_role·secret 키를 쓰지 않는다(아래 시험).
 */
const PUBLIC_READ = [
  "src/lib/content/strava-public.ts",
  "src/server/public-feed/strava-public-source-core.ts",
  "src/server/public-feed/strava-public-source.ts",
  "src/app/page.tsx",
];
/** 공개 읽기 파일끼리 부를 수 있는 길(정확한 경로만, 서버 Strava 모듈은 여전히 막는다) */
const PUBLIC_READ_IMPORT: Readonly<Record<string, readonly string[]>> = {
  "src/lib/content/strava-public.ts": ["@/components/home-strava"],
  "src/server/public-feed/strava-public-source-core.ts": ["@/lib/content/strava-public"],
  "src/server/public-feed/strava-public-source.ts": ["@/lib/content/strava-public", "./strava-public-source-core"],
  "src/app/page.tsx": ["@/server/public-feed/strava-public-source", "@/lib/content/strava-public", "../components/home-strava"],
};
/** src/server/strava를 import해도 되는 곳 */
const IMPORT_OK = [/^src\/server\/strava\//, /^src\/app\/api\/admin\/strava\//, /^src\/app\/api\/strava\/webhook\//, /^src\/app\/admin\/training\//];

describe("Strava import 경계", () => {
  it("주석을 뺀 코드에 strava가 나오는 파일은 허용 목록뿐", () => {
    const bad = files.filter((f) => /strava/i.test(code(f)) && !MENTION_OK.some((re) => re.test(f)) && !PUBLIC_VIEW.includes(f) && !PUBLIC_READ.includes(f));
    expect(bad).toEqual([]);
  });
  it("src/server/strava를 부르는 곳(정적·동적·상대)은 허용 목록뿐", () => {
    const importRe = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["'`]([^"'`]*strava[^"'`]*)["'`]/gi;
    const bad: string[] = [];
    for (const f of files) {
      for (const m of code(f).matchAll(importRe)) {
        if (!IMPORT_OK.some((re) => re.test(f)) && !(PUBLIC_VIEW_IMPORT[f] ?? []).includes(m[1]!) && !(PUBLIC_READ_IMPORT[f] ?? []).includes(m[1]!)) bad.push(`${f} → ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it("공개 화면·공개 피드·발행·AI·키트·책·회원 쪽 폴더에 Strava 코드 0(허용 목록과 별개로 한 번 더)", () => {
    const guarded = [
      /^src\/server\/public-feed\//,
      /^src\/server\/distribution\/(?!api-keys\/core\.ts$)/,
      /^src\/server\/publish-hub\//,
      /^src\/server\/training\//,
      /^src\/server\/books\//,
      /^src\/server\/participations\//,
      /^src\/kits\//,
      /^src\/app\/admin\/automation\//,
      /^src\/app\/page\.tsx$/,
      /^src\/app\/\(public\)\//,
      /^src\/app\/api\/(?!admin\/strava\/|strava\/webhook\/)/,
      /^src\/lib\//,
      /^src\/components\//,
    ];
    const hits = files.filter((f) => guarded.some((re) => re.test(f)) && /strava/i.test(code(f)) && !PUBLIC_VIEW.includes(f) && !PUBLIC_READ.includes(f));
    expect(hits).toEqual([]);
    // 지킴 목록이 실제 파일을 덮는지(경로가 바뀌어 빈 검사가 되지 않게)
    for (const re of [/^src\/server\/public-feed\//, /^src\/server\/training\//, /^src\/kits\//, /^src\/server\/distribution\//]) {
      expect(files.some((f) => re.test(f)), String(re)).toBe(true);
    }
  });
  it("공개 홈 Strava 표시 부품은 그리기만 한다: 서버 Strava 모듈·Supabase·fetch·서버 전용 모듈 0, home-strava.tsx는 react만", () => {
    for (const f of PUBLIC_VIEW) {
      const c = code(f);
      expect(c, f).not.toMatch(/server\/strava|supabase|\bfetch\s*\(|server-only|process\.env/i);
    }
    const imports = [...code("src/components/home-strava.tsx").matchAll(/(?:from\s+|import\s*\(\s*)["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
    expect(imports).toEqual(["react"]);
  });
  it("공개 읽기 파일은 공개 함수 하나만 공개 키로: 서버 Strava 모듈·service_role·secret·관리자 client·표 직접 읽기·rpc 인자 0", () => {
    for (const f of PUBLIC_READ) {
      const c = code(f);
      expect(c, f).not.toMatch(/server\/strava|service_role|secret|supabase\/admin|\.from\s*\(|process\.env/i);
    }
    const core = code("src/server/public-feed/strava-public-source-core.ts");
    expect([...core.matchAll(/\.rpc\(([^)]*)\)/g)].map((m) => m[1])).toEqual(["STRAVA_PUBLIC_RPC"]);
    expect(code("src/server/public-feed/strava-public-source.ts")).toMatch(/publishableKey/);
    // 홈은 진입점과 옮기는 함수만 부른다
    const page = [...code("src/app/page.tsx").matchAll(/from\s+["'`]([^"'`]*strava[^"'`]*)["'`]/gi)].map((m) => m[1]).sort();
    expect(page).toEqual(["../components/home-strava", "@/lib/content/strava-public", "@/server/public-feed/strava-public-source"]);
  });
  it("Strava 서버 모듈은 공개 키 연결·AI 모듈을 import하지 않는다(service_role 배선만)", () => {
    for (const f of files.filter((x) => /^src\/server\/strava\//.test(x))) {
      const c = code(f);
      expect(c, f).not.toMatch(/@\/kits\/|generation|openai|anthropic|gemini|perplexity|public-feed|publish-hub/i);
    }
  });
});

describe("Strava 공개 표시 금지 문구", () => {
  it("서버 코드가 부르는 Strava 주소는 API와 인증 다섯 곳뿐(활동 원본 링크는 DB 함수가 관리자 화면용으로만 만듦)", () => {
    const c = code("src/server/strava/core.ts");
    const links = [...c.matchAll(/https:\/\/www\.strava\.com\/[a-z0-9/]*/g)].map((m) => m[0]).sort();
    expect([...new Set(links)]).toEqual([
      "https://www.strava.com/api/v3",      "https://www.strava.com/oauth/authorize",
      "https://www.strava.com/oauth/deauthorize",
      "https://www.strava.com/oauth/revoke",
      "https://www.strava.com/oauth/token",
    ]);
  });
});
