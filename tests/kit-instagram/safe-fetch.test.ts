/**
 * safeFetch(카드뉴스 리메이크 수집·분석이 회원이 준 바깥 주소를 가져올 때 쓰는 안전 요청) — undici 7.30.5 올림과 함께(Claude-master msg_6af7a5f3ce63).
 * 실제 undici Agent·실제 fetch·로컬 http 서버로 확인한다(네트워크 없음).
 * DNS는 흉내: *.pub.test → 공개 주소(203.0.113.x), evil.test → 사설 주소.
 * 시험 쪽에서 Agent를 감싸, safeFetch가 고정(pin)한 주소를 기록하고 실제 접속만 로컬 서버(127.0.0.1)로 돌린다.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ pinned: [] as string[], dns: [] as string[] }));

vi.mock("node:dns/promises", () => ({
  lookup: async (host: string) => {
    h.dns.push(host);
    if (host === "evil.test") return [{ address: "10.0.0.7", family: 4 }];
    if (host === "mixed.test") return [{ address: "203.0.113.9", family: 4 }, { address: "192.168.0.2", family: 4 }];
    if (host.endsWith(".pub.test")) return [{ address: "203.0.113.10", family: 4 }];
    return [];
  },
}));

vi.mock("undici", async (importOriginal) => {
  const real = await importOriginal<typeof import("undici")>();
  type Cb = (err: Error | null, address: string, family: number) => void;
  type Lookup = (host: string, options: unknown, cb: Cb) => void;
  class PinRecordingAgent extends real.Agent {
    constructor(opts: { connect: { lookup: Lookup; autoSelectFamily?: boolean } }) {
      const original = opts.connect.lookup;
      super({
        ...opts,
        connect: {
          ...opts.connect,
          lookup: (host: string, options: unknown, cb: Cb) =>
            original(host, options, (err, address) => {
              h.pinned.push(address);
              cb(err, "127.0.0.1", 4);
            }),
        },
      } as never);
    }
  }
  return { ...real, Agent: PinRecordingAgent };
});

let server: Server;
let port = 0;
beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname === "/ok") return void res.end(`안녕 ${req.headers.host}`);
    if (u.pathname === "/hop") return void res.writeHead(302, { location: `http://b.pub.test:${port}/ok` }).end();
    if (u.pathname === "/to-private") return void res.writeHead(302, { location: `http://127.0.0.1:${port}/ok` }).end();
    if (u.pathname === "/to-evil") return void res.writeHead(301, { location: `http://evil.test:${port}/ok` }).end();
    if (u.pathname === "/loop") return void res.writeHead(302, { location: "/loop" }).end();
    if (u.pathname === "/slow") return void setTimeout(() => res.end("늦음"), 2000);
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});
beforeEach(() => {
  h.pinned.length = 0;
  h.dns.length = 0;
});

const mod = () => import("@/server/kit-instagram/lib/cardnews/safeFetch");

describe("safeFetch: 실제 undici로 공개 주소만", () => {
  it("공개 주소는 가져오고, 접속은 검사한 주소로 고정(DNS 다시 안 봄), Host 머리는 원래 이름", async () => {
    const { safeFetch } = await mod();
    const { response, finalUrl } = await safeFetch(`http://a.pub.test:${port}/ok`);
    expect(await response.text()).toBe(`안녕 a.pub.test:${port}`);
    expect(finalUrl.href).toBe(`http://a.pub.test:${port}/ok`);
    expect(h.pinned).toEqual(["203.0.113.10"]);
    expect(h.dns).toEqual(["a.pub.test"]);
  });
  it("넘겨주기(302)는 직접 따라가며 주소마다 다시 검사", async () => {
    const { safeFetch } = await mod();
    const { response, finalUrl } = await safeFetch(`http://a.pub.test:${port}/hop`);
    expect(await response.text()).toBe(`안녕 b.pub.test:${port}`);
    expect(finalUrl.hostname).toBe("b.pub.test");
    expect(h.dns).toEqual(["a.pub.test", "b.pub.test"]);
  });
  it("넘겨주기로 내부 주소(127.0.0.1)·사설 DNS 이름으로 가면 막음", async () => {
    const { safeFetch, BlockedUrlError } = await mod();
    await expect(safeFetch(`http://a.pub.test:${port}/to-private`)).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(safeFetch(`http://a.pub.test:${port}/to-evil`)).rejects.toThrow("내부·사설 네트워크 주소는 수집할 수 없습니다.");
    expect(h.pinned).toEqual(["203.0.113.10", "203.0.113.10"]); // 첫 공개 주소에만 접속, 내부 쪽은 접속 전에 멈춤
  });
  it("내부 주소는 처음부터 접속 없이 막음(localhost·사설 IP·IPv6 대응 주소·사설이 섞인 DNS·인증 정보·다른 프로토콜)", async () => {
    const { safeFetch, BlockedUrlError } = await mod();
    for (const u of [
      `http://localhost:${port}/ok`,
      `http://127.0.0.1:${port}/ok`,
      "http://10.1.2.3/",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::1]/",
      "http://evil.test/",
      "http://mixed.test/",
      "http://user:pw@a.pub.test/",
      "file:///etc/passwd",
      "http://nowhere.test/",
    ]) {
      await expect(safeFetch(u), u).rejects.toBeInstanceOf(BlockedUrlError);
    }
    expect(h.pinned).toEqual([]);
  });
  it("넘겨주기가 너무 많으면 멈춤(5번)", async () => {
    const { safeFetch } = await mod();
    await expect(safeFetch(`http://a.pub.test:${port}/loop`)).rejects.toThrow("리디렉트가 너무 많습니다.");
    expect(h.pinned).toHaveLength(6);
  });
  it("시간 초과: 넘긴 signal이 끝나면 요청을 버림", async () => {
    const { safeFetch } = await mod();
    const t0 = Date.now();
    await expect(safeFetch(`http://a.pub.test:${port}/slow`, { signal: AbortSignal.timeout(150) })).rejects.toThrow();
    expect(Date.now() - t0).toBeLessThan(1500);
  });
});
