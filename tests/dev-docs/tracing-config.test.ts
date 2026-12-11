/**
 * DEV-DOCS-ADMIN-HARDEN-R2-20261130 H2 — next.config.ts의 outputFileTracingIncludes가
 * 지침 색인(docs/dev-management/guidelines-index.json)과 정확히 일치하는지(넓은 디렉터리 포함 금지) 확인한다.
 * 실제 배포 묶음 포함 여부는 next build 산출물(.nft.json)로 따로 확인한다.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

const ROOT = join(__dirname, "..", "..");
const INDEX = "docs/dev-management/guidelines-index.json";
const index = JSON.parse(readFileSync(join(ROOT, INDEX), "utf8")) as { entries: { path: string }[] };
const expected = [INDEX, ...index.entries.map((e) => e.path)].map((p) => `./${p}`).sort();
const includes = (nextConfig.outputFileTracingIncludes ?? {}) as Record<string, string[]>;
const docsRoutes = ["/admin/dev-docs", "/admin/dev-docs/**", "/api/admin/dev-docs/**"];

describe("개발 문서 지침 파일 추적 설정", () => {
  it("지침을 읽는 경로(화면·읽기 API)에만 붙인다", () => {
    const routesWithDocs = Object.entries(includes)
      .filter(([, files]) => files.some((file) => expected.includes(file)))
      .map(([route]) => route);
    expect(routesWithDocs.sort()).toEqual(docsRoutes);
  });

  it.each(docsRoutes)("%s: 색인과 색인 대상 파일을 정확히 넣는다(빠짐·추가 없음)", (route) => {
    expect([...includes[route]!].sort()).toEqual(expected);
  });

  it("와일드카드·디렉터리 전체 포함이 없고, 모든 파일이 실제로 있다", () => {
    for (const p of expected) {
      expect(p).not.toMatch(/[*?{}[\]]/);
      expect(p.endsWith("/")).toBe(false);
      expect(existsSync(join(ROOT, p))).toBe(true);
    }
  });

  it("기존 OAuth no-referrer 헤더를 유지한다", async () => {
    const rules = await nextConfig.headers!();
    const ref = (src: string) => rules.find((r) => r.source === src)?.headers.find((h) => h.key === "Referrer-Policy")?.value;
    expect(ref("/api/distribution/oauth/:path*")).toBe("no-referrer");
  });
});
