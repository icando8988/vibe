import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Pexels 화면 삭제(주인님 12-05 "사용 안해 삭제해줘", 모든 화면 — IT12master msg_5892ee1e689e·msg_f3e76ecdc190).
 * 화면·선택지만 뺀다. 검색 함수·키 종류·DB 저장값은 그대로(저장된 키가 있어도 그리지 않을 뿐 오류 없음).
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
// 주석을 뺀 코드에서만 본다(설명 주석의 'Pexels'는 허용)
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const SCREENS = [
  "src/app/admin/automation/threads/settings/page.tsx",
  "src/kits/threads/components/posts/FreePhotoPicker.tsx",
  "src/kits/threads/components/settings/PhotoKeyCheckButton.tsx",
  "src/app/admin/automation/instagram/settings/page.tsx",
  "src/app/admin/automation/instagram/cardnews/background/page.tsx",
  "src/app/admin/automation/instagram/guide/page.tsx",
  "src/app/admin/automation/instagram/cardnews/guide/page.tsx",
  "src/components/kit-instagram/cardnews/studio/PhotoSearchPanel.tsx",
  "src/components/kit-instagram/posts/PostForm.tsx",
  "src/components/kit-instagram/settings/PhotoKeyCheckButton.tsx",
];

describe("화면에 보이는 Pexels 없음", () => {
  it.each(SCREENS)("%s: 'Pixabay·Pexels'·Pexels 키 받기 링크·pexels.com 주소 없음", (p) => {
    const c = code(p);
    expect(c).not.toContain("Pixabay·Pexels");
    expect(c).not.toContain("pexels.com");
    expect(c).not.toMatch(/Pexels (키 받기|에서 무료 키|무료 사진 키)/);
  });
  it("사진 키 묶음은 Pixabay 한 칸(쓰레드·인스타 설정)", () => {
    expect(code("src/app/admin/automation/threads/settings/page.tsx")).toContain('const PHOTO_PROVIDERS = ["pixabay"] as const;');
    expect(code("src/app/admin/automation/instagram/settings/page.tsx")).toContain('providers: ["pixabay"],');
  });
  it("사진 고르기 세 곳에 제공처 고르는 칸이 없다(Pixabay 고정)", () => {
    const pick = code("src/kits/threads/components/posts/FreePhotoPicker.tsx");
    const panel = code("src/components/kit-instagram/cardnews/studio/PhotoSearchPanel.tsx");
    const bg = code("src/app/admin/automation/instagram/cardnews/background/page.tsx");
    for (const c of [pick, panel]) {
      expect(c).not.toContain('aria-label="사진 제공처"');
      expect(c).toContain('const provider: PhotoProvider = "pixabay";');
    }
    expect(bg).not.toContain('aria-label="자동 채우기 사진 제공처"');
    expect(bg).toContain('const fillProvider: PhotoProvider = "pixabay";');
  });
  it("키 확인 단추는 Pixabay만 받는다", () => {
    for (const p of ["src/kits/threads/components/settings/PhotoKeyCheckButton.tsx", "src/components/kit-instagram/settings/PhotoKeyCheckButton.tsx"]) {
      expect(code(p)).toContain('{ provider }: { provider: "pixabay" }');
    }
  });
  it("인스타 'Pixabay 연결 확인' 단추는 투명 바탕(주인님 12-05 '버튼 텍스트 잘 안보여' — 초기화가 없어 브라우저 기본 밝은 회색 바탕이 깔렸었다)", () => {
    expect(code("src/components/kit-instagram/settings/PhotoKeyCheckButton.tsx")).toMatch(/className="[^"]* bg-transparent [^"]*text-slate-300/);
  });
  it("검색 함수·키 종류는 그대로(화면만 뺌)", () => {
    expect(read("src/kits/threads/lib/photoSearch.ts")).toContain('export type PhotoProvider = "pixabay" | "pexels";');
    expect(read("src/server/kit-instagram/lib/cardnews/photoSearch.ts")).toMatch(/pexels/);
    expect(read("src/server/distribution/api-keys/core.ts")).toContain('"pexels_api_key",');
  });
});
