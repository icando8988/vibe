/**
 * safeFetch 보강 후속(BE-SAFEFETCH-HARDEN-FOLLOWUP, Claude-master msg_8efd11f06b71, Claude-test 검수 관찰).
 * 1. 쓰레드 글 만들기 참고 주소를 서버에서도 화면과 같게 앞 3개까지만 가져온다.
 * 2. IPv4를 품은 IPv6(NAT64 64:ff9b::/96, 6to4 2002::/16) 안의 사설 IPv4도 내부 주소로 막는다.
 *    safeFetch를 쓰는 곳(쓰레드 참고 주소, 세 키트 글감 수집, 인스타 카드뉴스 수집)에 함께 적용되는지 확인한다.
 * safe-fetch.test.ts와 같은 틀: 실제 undici·실제 fetch·로컬 http 서버(네트워크 없음), DNS는 흉내.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ hits: [] as string[], prompts: [] as string[] }));

vi.mock("node:dns/promises", () => ({
  lookup: async (host: string) => {
    if (host === "nat64-private.test") return [{ address: "64:ff9b::a00:7", family: 6 }]; // 10.0.0.7
    if (host === "nat64-meta.test") return [{ address: "64:ff9b::a9fe:a9fe", family: 6 }]; // 169.254.169.254
    if (host === "sixto4-private.test") return [{ address: "2002:c0a8:101::1", family: 6 }]; // 192.168.1.1
    if (host.endsWith(".pub.test")) return [{ address: "8.8.8.8", family: 4 }];
    return [];
  },
}));

vi.mock("undici", async (importOriginal) => {
  const real = await importOriginal<typeof import("undici")>();
  type Cb = (err: Error | null, address: string, family: number) => void;
  type Lookup = (host: string, options: unknown, cb: Cb) => void;
  class LocalAgent extends real.Agent {
    constructor(opts: { connect: { lookup: Lookup; autoSelectFamily?: boolean } }) {
      const original = opts.connect.lookup;
      super({
        ...opts,
        connect: { ...opts.connect, lookup: (host: string, o: unknown, cb: Cb) => original(host, o, (err) => cb(err, "127.0.0.1", 4)) },
      } as never);
    }
  }
  return { ...real, Agent: LocalAgent };
});

vi.mock("@/kits/threads/lib/ai/operatorJson", () => ({
  generateOperatorJson: async (_actor: string, _system: string, user: string) => {
    h.prompts.push(user);
    return { content: "만든 글" };
  },
}));

let server: Server;
let port = 0;
beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    h.hits.push(`${(req.headers.host ?? "").split(":")[0]}${u.pathname}`);
    res.end(`<html><head><title>${u.pathname}</title></head><body><article>${"본문 ".repeat(40)}</article></body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});
beforeEach(() => {
  h.hits.length = 0;
  h.prompts.length = 0;
});

const sf = () => import("@/server/kit-instagram/lib/cardnews/safeFetch");

// 무거운 모듈을 미리 불러 둔다(첫 시험이 불러오기 시간을 떠안아 바쁠 때 기본 5초를 넘던 흔들림 막기, BE-TEST-FLAKY-TIMING).
beforeAll(async () => {
  await import("@/server/kit-instagram/lib/cardnews/safeFetch");
  await import("@/kits/threads/lib/ai/generator");
  await import("@/app/admin/automation/blog/_utils/ai/collector");
  await import("@/kits/threads/lib/ai/collector");
  await import("@/server/kit-instagram/lib/ai/collector");
}, 60_000);

describe("safeFetch: IPv4를 품은 IPv6", () => {
  it("NAT64·6to4 안의 사설 IPv4는 막음(주소를 바로 적어도, DNS가 돌려줘도)", async () => {
    const { assertPublicUrl, BlockedUrlError } = await sf();
    for (const u of [
      "http://[64:ff9b::a00:1]/", // 10.0.0.1
      "http://[64:ff9b::7f00:1]/", // 127.0.0.1
      "http://[64:ff9b::127.0.0.1]/", // 같은 주소를 점 표기로
      "http://[64:ff9b::a9fe:a9fe]/", // 169.254.169.254
      "http://[64:ff9b::c0a8:1]/", // 192.168.0.1
      "http://[64:ff9b:0:0:0:0:ac10:1]/", // 172.16.0.1, 줄이지 않은 모양
      "http://[64:ff9b:1::808:808]/", // 지역용 NAT64는 통째로
      "http://[2002:a00:1::]/", // 6to4 10.0.0.1
      "http://[2002:7f00:1::1]/", // 6to4 127.0.0.1
      "http://[2002:a9fe:a9fe::]/", // 6to4 169.254.169.254
      "http://[2002:c0a8:101:5::1]/", // 6to4 192.168.1.1
      "http://nat64-private.test/",
      "http://nat64-meta.test/",
      "http://sixto4-private.test/",
    ]) {
      await expect(assertPublicUrl(u), u).rejects.toBeInstanceOf(BlockedUrlError);
    }
  });

  // BE-PRIVATE-ADDR-POLICY-UNIFY: 공용 판정(2000::/3 허용 목록)으로 바뀌어 NAT64·6to4는 안 IPv4가 공개여도 통째로 막는다.
  it("NAT64·6to4는 공개 IPv4를 품어도 막고, 일반 공개 IPv6는 통과", async () => {
    const { assertPublicUrl, BlockedUrlError } = await sf();
    for (const u of ["http://[64:ff9b::808:808]/", "http://[2002:808:808::1]/"]) {
      await expect(assertPublicUrl(u), u).rejects.toBeInstanceOf(BlockedUrlError);
    }
    const u = "http://[2001:4860:4860::8888]/";
    expect((await assertPublicUrl(u)).hostname, u).toBe(new URL(u).hostname);
  });

  it("예전부터 막던 것은 그대로(IPv4 대응 주소·고유 지역·링크 지역·멀티캐스트)", async () => {
    const { assertPublicUrl, BlockedUrlError } = await sf();
    for (const u of ["http://[::ffff:127.0.0.1]/", "http://[::1]/", "http://[fd00::1]/", "http://[fe80::1]/", "http://[ff02::1]/"]) {
      await expect(assertPublicUrl(u), u).rejects.toBeInstanceOf(BlockedUrlError);
    }
  });
});

describe("safeFetch를 쓰는 곳에 함께 적용", () => {
  const BLOCKED = ["http://nat64-private.test/x", "http://[2002:a00:1::]/x"];

  it("인스타 카드뉴스 수집(safeFetch 직접)", async () => {
    const { safeFetch } = await sf();
    for (const u of BLOCKED) await expect(safeFetch(u), u).rejects.toThrow("내부·사설 네트워크 주소는 수집할 수 없습니다.");
  });

  it("쓰레드 참고 주소 발췌는 null", async () => {
    const { fetchUrlExcerpt } = await import("@/kits/threads/lib/ai/generator");
    for (const u of BLOCKED) expect(await fetchUrlExcerpt(u), u).toBeNull();
  });

  it.each([
    ["블로그", () => import("@/app/admin/automation/blog/_utils/ai/collector")],
    ["쓰레드", () => import("@/kits/threads/lib/ai/collector")],
    ["인스타", () => import("@/server/kit-instagram/lib/ai/collector")],
  ])("%s 키트 글감 수집은 오류", async (_n, load) => {
    const c = (await load()) as { fetchUrlText(u: string): Promise<string> };
    for (const u of BLOCKED) await expect(c.fetchUrlText(u), u).rejects.toThrow("내부·사설 네트워크 주소는 수집할 수 없습니다.");
  });

  it("어느 경우에도 로컬 서버에 접속하지 않음", () => {
    expect(h.hits).toEqual([]);
  });
});

describe("쓰레드 글 만들기: 참고 주소는 서버에서도 앞 3개까지만", () => {
  it("빈 칸·글자가 아닌 값은 먼저 빼고, 남은 것 중 앞 3개만 가져와 글에 붙인다", async () => {
    const { generatePostContent, MAX_REFERENCE_URLS } = await import("@/kits/threads/lib/ai/generator");
    expect(MAX_REFERENCE_URLS).toBe(3);
    const urls = [1, 2, 3, 4, 5].map((i) => `http://a.pub.test:${port}/p${i}`);
    const input = { topic: "몽골", tone: "친근함" as const, keywords: [], referenceUrls: ["  ", 7 as unknown as string, ...urls] };
    expect((await generatePostContent(input, "00000000-0000-4000-8000-0000000000a1")).content).toBe("만든 글");
    expect(h.hits.sort()).toEqual(["a.pub.test/p1", "a.pub.test/p2", "a.pub.test/p3"]);
    const p = h.prompts[0]!;
    for (const u of urls.slice(0, 3)) expect(p).toContain(`- ${u} (페이지 본문 요약:`);
    for (const u of urls.slice(3)) expect(p).not.toContain(u);
  });

  it("3개 이하면 예전과 같음", async () => {
    const { generatePostContent } = await import("@/kits/threads/lib/ai/generator");
    await generatePostContent({ topic: "몽골", tone: "친근함", keywords: [], referenceUrls: [`http://a.pub.test:${port}/only`] }, "00000000-0000-4000-8000-0000000000a1");
    expect(h.hits).toEqual(["a.pub.test/only"]);
  });
});
