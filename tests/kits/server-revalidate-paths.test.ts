import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 키트 서버 쪽 revalidatePath·redirect()·NextResponse.redirect 주소가 실제 app 경로인지(CC-BACKEND-01 2026-12-06, 지휘처 msg_fbb445e18cd6).
 * 키트 이식 때 앞부분(/admin/automation/…)이 빠진 주소(/posts/…, /dashboard)는 화면을 새로 고치지 못하거나 없는 쪽으로 보낸다.
 * 화면 파일(page.tsx·layout.tsx·components)의 링크는 Front 몫이라 여기서 보지 않는다.
 */
const walk = (d: string, out: string[] = []): string[] => {
  for (const name of readdirSync(d)) {
    const p = `${d}/${name}`;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
};

// app 경로 목록(page·route). (group) 폴더는 주소에 안 나타나므로 뺀다.
const ROUTES = walk("src/app")
  .filter((f) => /\/(page|route)\.(ts|tsx)$/.test(f))
  .map((f) => "/" + f.replace(/^src\/app\/?/, "").replace(/\/?(page|route)\.(ts|tsx)$/, "").split("/").filter((s) => s && !/^\(.*\)$/.test(s)).join("/"));
const ROUTE_RES = ROUTES.map((r) => new RegExp("^" + r.replace(/\[\[?\.\.\.[^\]]+\]\]?/g, ".+").replace(/\[[^\]]+\]/g, "[^/]+") + "$"));
const isAppRoute = (p: string) => ROUTE_RES.some((re) => re.test(p));

const SERVER_FILES = [
  ...walk("src/kits").filter((f) => /\/lib\//.test(f)),
  ...readdirSync("src/server").filter((d) => d.startsWith("kit-")).flatMap((d) => walk(join("src/server", d).split("\\").join("/"))),
  ...walk("src/app/admin/automation").filter((f) => /actions\.ts$|\/_utils\//.test(f)),
  ...walk("src/app/api/automation").filter((f) => /\/route\.ts$/.test(f)),
];

type Found = { file: string; line: number; call: string; path: string };
/** 따옴표·백틱 글자로 시작하는 주소만 모은다. `${siteUrl}`은 앞에서 떼고, 같은 파일의 const 이름 하나짜리 주소도 풀어 본다. */
function collect(): { found: Found[]; unresolved: string[] } {
  const found: Found[] = [];
  const unresolved: string[] = [];
  const CALL = /(revalidatePath|NextResponse\.redirect|(?<![.\w])redirect)\(\s*/g;
  for (const file of SERVER_FILES) {
    const src = readFileSync(file, "utf8");
    const consts = new Map<string, string>();
    for (const m of src.matchAll(/^(?:export )?const ([A-Z_]+) = "(\/[^"]*)";$/gm)) consts.set(m[1]!, m[2]!);
    for (const m of src.matchAll(CALL)) {
      const line = src.slice(0, m.index).split("\n").length;
      const rest = src.slice(m.index! + m[0].length);
      const q = rest[0];
      let raw: string | null = null;
      if (q === '"' || q === "'" || q === "`") raw = rest.slice(1, rest.indexOf(q, 1));
      else {
        const id = /^([A-Z_]+)\s*\)/.exec(rest)?.[1];
        if (id && consts.has(id)) raw = consts.get(id)!;
      }
      if (raw === null) {
        unresolved.push(`${file}:${line}`);
        continue;
      }
      let p = raw.replace(/^\$\{siteUrl\}/, "");
      for (const [k, v] of consts) p = p.split(`\${${k}}`).join(v);
      if (/^https?:/.test(p) || !p.startsWith("/")) continue;
      found.push({ file, line, call: m[1]!, path: p.split(/[?#]/)[0]!.replace(/\$\{[^}]+\}/g, "X").replace(/\/$/, "") || "/" });
    }
  }
  return { found, unresolved };
}

describe("키트 서버 쪽 새로 고침·이동 주소", () => {
  const { found, unresolved } = collect();

  it("모은 주소가 비어 있지 않다(검사가 헛돌지 않음)", () => {
    expect(SERVER_FILES.length).toBeGreaterThan(20);
    expect(found.length).toBeGreaterThan(60);
    expect(found.some((f) => f.call === "revalidatePath")).toBe(true);
    expect(found.some((f) => f.call === "redirect")).toBe(true);
    expect(found.some((f) => f.call === "NextResponse.redirect")).toBe(true);
  });

  it("모든 주소가 실제 app 경로(page·route)다", () => {
    const missing = found.filter((f) => !isAppRoute(f.path)).map((f) => `${f.file}:${f.line} ${f.call}(${f.path})`);
    expect(missing).toEqual([]);
  });

  it("글자로 풀 수 없는 주소는 정해진 몇 곳뿐(외부 OAuth·게시 뒤 돌아갈 주소 함수·로그인 뒤 이동)", () => {
    const allowed = [
      "src/app/admin/automation/threads/publish-actions.ts",
      "src/kits/threads/lib/actions/auth.ts",
      "src/server/kit-instagram/lib/actions/accounts.ts",
      "src/server/kit-instagram/lib/cardnews/access.ts", // 설명 주석 안의 redirect( 글자
      // 구글 블로그 연결(2026-12-12 되살림): 외부 구글 동의 화면 주소와, 상수 CONNECT_PAGE(/admin/automation/wp/connect)로 만든 돌아갈 주소
      "src/app/api/automation/wp/oauth/google/start/route.ts",
      "src/app/api/automation/wp/oauth/google/callback/route.ts",
    ];
    expect(unresolved.filter((u) => !allowed.some((a) => u.startsWith(`${a}:`)))).toEqual([]);
  });

  it("쓰레드 키트: 옛 주소(/posts/…·/dashboard) 대신 /admin/automation/threads 아래로", () => {
    const posts = readFileSync("src/kits/threads/lib/actions/posts.ts", "utf8");
    expect(posts).not.toMatch(/revalidatePath\(`\/posts\//);
    expect(posts).not.toContain('"/dashboard"');
    // 원래 맞던 2곳 + 이번에 고친 게시·재전송 2곳 = 4곳
    expect(posts.split("revalidatePath(`/admin/automation/threads/posts/${postId}`);").length - 1).toBe(4);
    expect(posts).toContain('revalidatePath("/admin/automation/threads");');
    const auth = readFileSync("src/kits/threads/lib/actions/auth.ts", "utf8");
    expect(auth).not.toContain('"/dashboard"');
    expect(auth).toContain('return "/admin/automation/threads";');
    expect(isAppRoute("/admin/automation/threads")).toBe(true);
    expect(isAppRoute("/admin/automation/threads/posts/abc")).toBe(true);
    expect(isAppRoute("/posts/abc")).toBe(false);
    expect(isAppRoute("/dashboard")).toBe(false);
  });
});
