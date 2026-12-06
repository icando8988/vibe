/**
 * VIBE-THREADS-LIVE-REFERRER-HEADER — Threads 실발행 진입점 Referrer-Policy가 no-referrer로 남는지,
 * next.config 헤더 규칙 순서·캐시 헤더·OAuth 순서를 함께 확인한다.
 */
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

const LIVE = "/api/distribution/live/threads/run";
const OAUTH = "/api/distribution/oauth/:path*";

type Rule = { source: string; headers: Array<{ key: string; value: string }> };

// Next 경로 패턴 중 이 검사에 필요한 형태만 다룬다: 정확한 경로와 끝의 "/:path*".
function applies(source: string, path: string): boolean {
  if (source.endsWith("/:path*")) {
    const base = source.slice(0, -"/:path*".length);
    return base === "" || path === base || path.startsWith(`${base}/`);
  }
  return source === path;
}

// 같은 키는 뒤에 적용된 규칙이 앞 규칙을 덮는다.
function effective(rules: Rule[], path: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of rules) if (applies(r.source, path)) for (const h of r.headers) out.set(h.key, h.value);
  return out;
}

async function rules(): Promise<Rule[]> {
  return ((await nextConfig.headers?.()) ?? []) as Rule[];
}

describe("next.config: Threads 실발행 진입점 헤더", () => {
  it("정확한 경로 규칙이 전역·/api 규칙 뒤, OAuth 규칙 앞에 있다", async () => {
    const r = await rules();
    const idxGlobal = r.findIndex((x) => x.source === "/:path*");
    const idxApi = r.findIndex((x) => x.source === "/api/:path*");
    const idxLive = r.findIndex((x) => x.source === LIVE);
    const idxOauth = r.findIndex((x) => x.source === OAUTH);
    expect(idxGlobal).toBeGreaterThanOrEqual(0);
    expect(idxApi).toBeGreaterThan(idxGlobal);
    expect(idxLive).toBeGreaterThan(idxApi);
    expect(idxOauth).toBeGreaterThan(idxLive);
    expect(r.filter((x) => x.source === LIVE)).toHaveLength(1);
    expect(r[idxLive]?.headers).toEqual([{ key: "Referrer-Policy", value: "no-referrer" }]);
  });

  it("실발행 진입점의 최종 Referrer-Policy는 no-referrer, 캐시 헤더는 그대로", async () => {
    const eff = effective(await rules(), LIVE);
    expect(eff.get("Referrer-Policy")).toBe("no-referrer");
    expect(eff.get("Cache-Control")).toBe("private, no-store, max-age=0");
    expect(eff.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(eff.get("X-Content-Type-Options")).toBe("nosniff");
    expect(eff.get("X-Frame-Options")).toBe("DENY");
  });

  it("다른 API·하위 경로는 전역 Referrer-Policy를 유지하고 OAuth는 no-referrer", async () => {
    const r = await rules();
    expect(effective(r, "/api/distribution/live/threads").get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(effective(r, `${LIVE}/extra`).get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(effective(r, "/api/distribution/jobs").get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(effective(r, "/api/distribution/jobs").get("Cache-Control")).toBe("private, no-store, max-age=0");
    expect(effective(r, "/api/distribution/oauth/threads/callback").get("Referrer-Policy")).toBe("no-referrer");
    expect(effective(r, "/").get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
  });
});
