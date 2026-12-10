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
  /^src\/server\/distribution\/api-keys\/core\.ts$/, // 키 저장소 provider 이름(strava_client_id·secret)
  /^src\/app\/admin\/distribution\/connections\/api-key-model\.ts$/, // 관리자 키 화면 묶음
];
/** src/server/strava를 import해도 되는 곳 */
const IMPORT_OK = [/^src\/server\/strava\//, /^src\/app\/api\/admin\/strava\//, /^src\/app\/api\/strava\/webhook\//, /^src\/app\/admin\/training\//];

describe("Strava import 경계", () => {
  it("주석을 뺀 코드에 strava가 나오는 파일은 허용 목록뿐", () => {
    const bad = files.filter((f) => /strava/i.test(code(f)) && !MENTION_OK.some((re) => re.test(f)));
    expect(bad).toEqual([]);
  });
  it("src/server/strava를 부르는 곳(정적·동적·상대)은 허용 목록뿐", () => {
    const importRe = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["'`]([^"'`]*strava[^"'`]*)["'`]/gi;
    const bad: string[] = [];
    for (const f of files) {
      for (const m of code(f).matchAll(importRe)) {
        if (!IMPORT_OK.some((re) => re.test(f))) bad.push(`${f} → ${m[1]}`);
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
    const hits = files.filter((f) => guarded.some((re) => re.test(f)) && /strava/i.test(code(f)));
    expect(hits).toEqual([]);
    // 지킴 목록이 실제 파일을 덮는지(경로가 바뀌어 빈 검사가 되지 않게)
    for (const re of [/^src\/server\/public-feed\//, /^src\/server\/training\//, /^src\/kits\//, /^src\/server\/distribution\//]) {
      expect(files.some((f) => re.test(f)), String(re)).toBe(true);
    }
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
