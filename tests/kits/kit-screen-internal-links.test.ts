/**
 * FRONT-KIT-LINK-PREFIX(12-06): 키트 이식 때 주소 앞부분(/admin/automation/…)이 빠져 없는 화면(404)으로 가던 링크를 막는다.
 * 세 키트의 화면 파일(.tsx)에서 '/'로 시작하는 글자 주소를 모두 모아, src/app 안에 실제 화면·경로가 있는지 본다.
 * - 서버 쪽 revalidatePath·서버 동작 redirect(.ts)는 Backend(BE-KIT-REVALIDATE-PATHS) 몫이라 여기서 보지 않는다.
 * - ${…} 자리는 동적 세그먼트([id] 등)로 본다. 블로그 주소 도우미는 실제 반환값으로 바꿔 넣는다.
 * - /downloads/<이름>-latest.zip 은 빌드 때 만들어지고(.gitignore, prebuild가 환경 값 있을 때만) 새 clone·CI에는 없다.
 *   그래서 빌드 스크립트 KIT_EXTENSIONS에 그 이름이 있고 확장 폴더(manifest.json)가 있는지로 본다(R2, Tester 보완 요청).
 *   그 밖의 /downloads/… 는 public 파일이 있어야 한다.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KIT_EXTENSIONS } from "../../scripts/build-kit-extension-zips.mjs";

const ROOT = process.cwd();
const DIRS = ["src/app/admin/automation/blog", "src/app/admin/automation/instagram", "src/app/admin/automation/threads", "src/kits"];
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const walk = (d: string): string[] =>
  readdirSync(join(ROOT, d)).flatMap((n) => {
    const p = `${d}/${n}`;
    return statSync(join(ROOT, p)).isDirectory() ? walk(p) : n.endsWith(".tsx") ? [p] : [];
  });

const ENTRY = ["page.tsx", "page.ts", "route.ts", "route.tsx"];
/** src/app 아래에서 주소에 맞는 page·route가 있는지. (group) 폴더는 건너뛰고, [x]는 아무 한 칸, [...x]·[[...x]]는 나머지 전부. */
function appRouteExists(url: string): boolean {
  const segs = url.split(/[?#]/)[0]!.split("/").filter(Boolean);
  const go = (dir: string, i: number): boolean => {
    if (i === segs.length && ENTRY.some((f) => existsSync(join(dir, f)))) return true;
    let subs: string[];
    try {
      subs = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return false;
    }
    return subs.some((n) => {
      if (/^\(.+\)$/.test(n)) return go(join(dir, n), i);
      if (i === segs.length) return false;
      if (/^\[\[?\.\.\./.test(n)) return true;
      if (/^\[.+\]$/.test(n)) return go(join(dir, n), i + 1);
      return n === segs[i] && go(join(dir, n), i + 1);
    });
  };
  return go(join(ROOT, "src/app"), 0);
}

/** /downloads/… 주소가 배포본에 실제로 있을지. 빌드가 만드는 확장 ZIP은 만드는 목록·원본 폴더로, 나머지는 public 파일로 본다. */
function downloadExists(path: string): boolean {
  const m = /^\/downloads\/(.+)-latest\.zip$/.exec(path);
  const kit = m ? KIT_EXTENSIONS.find((k) => k.zip === m[1]) : undefined;
  if (kit) return existsSync(join(ROOT, kit.dir, "manifest.json"));
  return existsSync(join(ROOT, "public", path));
}

const BLOG_BASE = "/admin/automation/blog";
const BLOG_AUTH = "/login";

type Found = { at: string; raw: string; url: string };
function collect(): Found[] {
  const out: Found[] = [];
  // 따옴표·백틱 안에서 '/'+글자로 시작하는 것(//로 시작하는 외부 주소 제외). 블로그 도우미로 시작하는 백틱도 모은다.
  const RE = /(["'`])((?:\/(?!\/)|\$\{getBlog(?:Base|Auth)Path\(\)\})[^"'`\s]*)\1/g;
  for (const d of DIRS) {
    for (const f of walk(d)) {
      read(f)
        .split("\n")
        .forEach((line, i) => {
          if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
          for (const m of line.matchAll(RE)) {
            const raw = m[2]!;
            const url = raw
              .replace(/\$\{getBlogBasePath\(\)\}/g, BLOG_BASE)
              .replace(/\$\{getBlogAuthPath\(\)\}/g, BLOG_AUTH)
              .replace(/\$\{[^}]*\}/g, "x");
            if (url.length < 2 || !/^\/[A-Za-z]/.test(url)) continue;
            out.push({ at: `${f}:${i + 1}`, raw, url });
          }
        });
    }
  }
  return out;
}

describe("키트 화면 안 내부 링크", () => {
  it("블로그 주소 도우미 값이 시험이 넣는 값과 같다", () => {
    const src = read("src/app/admin/automation/blog/_utils/basePath.ts");
    expect(src).toContain(`return "${BLOG_BASE}";`);
    expect(src).toContain(`return "${BLOG_AUTH}";`);
  });

  it("'/'로 시작하는 주소는 모두 실제 화면·경로(또는 public 파일)를 가리킨다", () => {
    const found = collect();
    expect(found.length).toBeGreaterThan(50);
    const missing = found.filter(({ url }) => {
      const path = url.split(/[?#]/)[0]!;
      if (path.startsWith("/downloads/")) return !downloadExists(path);
      return !appRouteExists(path);
    });
    expect(missing.map((m) => `${m.at} ${m.raw}`)).toEqual([]);
  });

  it("쓰레드 게시글 거르기 칩은 모두 게시글 관리 화면으로 간다(12-06 /posts 404 고침)", () => {
    const page = read("src/app/admin/automation/threads/posts/page.tsx");
    expect(page).toContain('href={filter.value === "all" ? "/admin/automation/threads/posts" : `/admin/automation/threads/posts?status=${filter.value}`}');
    expect(page).not.toMatch(/[`"']\/posts\?status=/);
    // 같은 화면이 주소의 status로 실제로 거른다
    expect(page).toContain("const { status } = await searchParams;");
    expect(page).toMatch(/if \(status && status !== "all" && isPostStatus\(status\)\) \{\s*query = query\.eq\("status", status\);/);
  });

  it("조사기 자체 확인: 없는 주소는 없음으로, 동적·묶음 폴더 주소는 있음으로 본다", () => {
    expect(appRouteExists("/posts")).toBe(false);
    expect(appRouteExists("/dashboard")).toBe(false);
    expect(appRouteExists("/admin/automation/threads/posts")).toBe(true);
    expect(appRouteExists("/admin/automation/threads/posts/x")).toBe(true);
    expect(appRouteExists("/admin/automation/threads/posts/x/edit")).toBe(true);
    expect(appRouteExists("/login")).toBe(true);
  });

  it("확장 ZIP 주소는 빌드 스크립트가 만드는 이름일 때만 있음으로 본다(public/downloads가 비어 있어도)", () => {
    expect(KIT_EXTENSIONS.map((k) => k.zip)).toContain("ai-auto-blog-extension");
    expect(downloadExists("/downloads/ai-auto-blog-extension-latest.zip")).toBe(true);
    expect(downloadExists("/downloads/ai-auto-blog-extensoin-latest.zip")).toBe(false);
    expect(downloadExists("/downloads/no-such-file.zip")).toBe(false);
  });
});
