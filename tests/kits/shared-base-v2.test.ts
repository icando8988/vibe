/**
 * 공용 바탕 2판(CC-BACKEND-01, 2026-12-04): 확장 ZIP 빌드 훅, 패키지, git 무시, 키트 Tailwind와 사이트 틀 이름 겹침 방지.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { buildKitZips, fillMarkers, hasLeftover, httpsOrigin, KIT_EXTENSIONS, planKitZips } from "../../scripts/build-kit-extension-zips.mjs";

const SITE = "https://site.example";
const SUPA = "https://abcdefghijkl.supabase.co";
const ENV = { NEXT_PUBLIC_SITE_URL: `${SITE}/`, NEXT_PUBLIC_SUPABASE_URL: SUPA };

describe("확장 ZIP 계산", () => {
  it.each([
    ["https://a.example", "https://a.example"],
    ["https://a.example/", "https://a.example"],
    ["\uFEFF https://a.example ", "https://a.example"],
    ["http://a.example", null],
    ["https://a.example/path", null],
    ["", null],
    [undefined, null],
  ])("httpsOrigin(%j) → %j", (raw, want) => {
    expect(httpsOrigin(raw)).toBe(want);
  });

  it("자리 표시를 채우고, 남은 자리·다른 Supabase 주소를 찾는다", () => {
    const filled = fillMarkers('["__SITE_URL__/*","__SUPABASE_URL__/*"] __SITE_URL__', SITE, SUPA);
    expect(filled).toBe(`["${SITE}/*","${SUPA}/*"] ${SITE}`);
    expect(hasLeftover(filled, SUPA)).toBe(false);
    expect(hasLeftover(`${filled} __SUPABASE_URL__`, SUPA)).toBe(true);
    expect(hasLeftover(`${filled} https://otherproject1.supabase.co`, SUPA)).toBe(true);
  });

  it("확장 폴더가 없거나 주소가 없으면 건너뛴다(빌드는 막지 않음)", () => {
    expect(planKitZips(ENV, () => false)).toEqual(KIT_EXTENSIONS.map(() => expect.objectContaining({ action: "skip", reason: "확장 폴더 없음" })));
    expect(planKitZips({ NEXT_PUBLIC_SITE_URL: SITE }, () => true)[0]).toMatchObject({ action: "skip" });
    expect(planKitZips(ENV, () => true)[0]).toMatchObject({ action: "build", siteUrl: SITE, supabaseUrl: SUPA, zip: "ai-auto-blog-extension" });
  });

  it("ZIP 이름은 블로그 화면의 내려받기 링크와 같다", () => {
    expect(KIT_EXTENSIONS).toEqual([
      { dir: "extension/blog-kit", zip: "ai-auto-blog-extension" },
      { dir: "extension/tistory-kit", zip: "tistory-auto-blog-extension", downloadDir: "extension-downloads" },
    ]);
  });
});

describe("확장 ZIP 만들기(임시 폴더)", () => {
  const fakeRoot = () => {
    const root = mkdtempSync(join(tmpdir(), "kitzip-"));
    mkdirSync(join(root, "extension", "blog-kit", "icons"), { recursive: true });
    writeFileSync(join(root, "extension", "blog-kit", "manifest.json"), JSON.stringify({ host_permissions: ["__SITE_URL__/*", "__SUPABASE_URL__/*"] }));
    writeFileSync(join(root, "extension", "blog-kit", "background.js"), 'const API = "__SITE_URL__/api";');
    writeFileSync(join(root, "extension", "blog-kit", "icons", "icon16.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x5f, 0x5f]));
    return root;
  };

  it("주소를 채운 ZIP을 public/downloads에 만들고 원본 폴더는 그대로 둔다", async () => {
    const root = fakeRoot();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const [r] = await buildKitZips(root, ENV);
    log.mockRestore();
    expect(r).toMatchObject({ action: "build" });
    const zip = await JSZip.loadAsync(readFileSync(join(root, "public", "downloads", "ai-auto-blog-extension-latest.zip")));
    expect(Object.keys(zip.files).sort()).toEqual(["background.js", "icons/", "icons/icon16.png", "manifest.json"]);
    expect(await zip.file("background.js")!.async("string")).toBe(`const API = "${SITE}/api";`);
    expect(JSON.parse(await zip.file("manifest.json")!.async("string")).host_permissions).toEqual([`${SITE}/*`, `${SUPA}/*`]);
    expect(Array.from(await zip.file("icons/icon16.png")!.async("uint8array"))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x5f, 0x5f]);
    expect(readFileSync(join(root, "extension", "blog-kit", "background.js"), "utf8")).toContain("__SITE_URL__");
  }, 60_000);

  it("다른 Supabase 주소가 박혀 있으면 ZIP을 만들지 않고 멈춘다", async () => {
    const root = fakeRoot();
    writeFileSync(join(root, "extension", "blog-kit", "sidepanel.js"), 'fetch("https://otherproject1.supabase.co/x")');
    await expect(buildKitZips(root, ENV)).rejects.toThrow(/sidepanel\.js/);
    expect(existsSync(join(root, "public", "downloads", "ai-auto-blog-extension-latest.zip"))).toBe(false);
  });

  it("확장 폴더가 없으면 아무것도 만들지 않는다", async () => {
    const root = mkdtempSync(join(tmpdir(), "kitzip-empty-"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await buildKitZips(root, ENV)).toEqual(KIT_EXTENSIONS.map(({ zip }) => expect.objectContaining({ action: "skip", zip })));
    log.mockRestore();
    expect(existsSync(join(root, "public"))).toBe(false);
  });
});

describe("공용 파일", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  it("빌드 전에 확장 ZIP 훅이 돌고, archiver·domhandler 판을 고정한다", () => {
    expect(pkg.scripts.prebuild).toBe("node scripts/build-kit-extension-zips.mjs");
    expect(pkg.dependencies.archiver).toBe("7.0.1");
    expect(pkg.dependencies.domhandler).toBe("5.0.3");
  });
  it("확장 설치 폴더와 빌드 ZIP은 git에 넣지 않는다", () => {
    const lines = readFileSync(".gitignore", "utf8").split("\n");
    expect(lines).toEqual(expect.arrayContaining(["/.extension-build/", "/public/downloads/*.zip"]));
  });
  it("빌드 훅은 .env 파일을 읽지 않는다", () => {
    const src = readFileSync("scripts/build-kit-extension-zips.mjs", "utf8").replace(/\/\/[^\n]*/g, "");
    // process.env(빌드 환경변수)는 쓰되, .env·.env.local 같은 파일 이름 문자열은 없어야 한다.
    expect(src).not.toMatch(/["'`][^"'`\n]*\.env/);
    expect(src).not.toMatch(/readFileSync\([^)]*env/);
  });
});

describe("키트 Tailwind와 사이트 틀 이름 겹침 방지(Tester 블로그 검수 참고 1)", () => {
  // 키트 Tailwind 유틸리티(kit-tailwind.css)는 범위 없이 자동화 화면 전체에 실린다. 자동화 화면을 감싸는 사이트 틀이
  // hidden·container·flex 같은 맨 이름을 쓰면 그 화면에서만 모양이 바뀐다. 그래서 사이트 틀은 ds- 이름만 쓴다.
  const SHELL = [
    "src/app/layout.tsx",
    "src/app/admin/layout.tsx",
    "src/components/admin/admin-menu-links.tsx",
    "src/components/admin/admin-photo-band.tsx",
    "src/components/site-header.tsx",
    "src/components/site-footer.tsx",
    "src/components/email-text.tsx",
  ];
  it.each(SHELL)("%s의 class 이름은 모두 ds-로 시작한다", (file) => {
    const src = readFileSync(file, "utf8");
    const names = [...src.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)].flatMap((m) => (m[1] ?? m[2] ?? "").replace(/\$\{[^}]*\}/g, " ").split(/\s+/)).filter(Boolean);
    expect(names.filter((n) => !n.startsWith("ds-"))).toEqual([]);
  });
});
