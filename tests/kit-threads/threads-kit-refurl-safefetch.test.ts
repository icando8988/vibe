/**
 * 쓰레드 글 만들기 참고 주소 발췌(BE-THREADS-REFURL-SAFEFETCH, Claude-master msg_93f8aed6c337).
 * 예전: fetch로 바로 가져와 내부 주소·내부로 넘겨주기를 막지 못했고, 4초 타이머를 머리글 직후 풀어 본문 읽기는 시간·크기 제한이 없었다.
 * 지금: safeFetch(공개 주소만, DNS 고정, 넘겨주기마다 검사) + 시간 제한이 본문까지 + 본문 앞 1MB까지만.
 * safe-fetch.test.ts와 같은 틀: 실제 undici·실제 fetch·로컬 http 서버(네트워크 없음), DNS는 흉내(*.pub.test → 공개 주소).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ hits: [] as string[], prompts: [] as string[], drips: 0 }));

vi.mock("node:dns/promises", () => ({
  lookup: async (host: string) => (host.endsWith(".pub.test") ? [{ address: "8.8.8.8", family: 4 }] : []),
}));

vi.mock("undici", async (importOriginal) => {
  const real = await importOriginal<typeof import("undici")>();
  type Cb = (err: Error | null, address: string, family: number) => void;
  type Lookup = (host: string, options: unknown, cb: Cb) => void;
  // 검사한 공개 주소(8.8.8.8)에 고정된 접속을 로컬 서버로 돌린다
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

const BIG = 1024 * 1024;
let server: Server;
let port = 0;
beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    h.hits.push(u.pathname);
    if (u.pathname === "/ok") return void res.end("<html><head><title> 몽골 여행 </title><style>.a{}</style></head><body><script>x()</script><p>초원과   별</p></body></html>");
    if (u.pathname === "/to-private") return void res.writeHead(302, { location: `http://127.0.0.1:${port}/ok` }).end();
    if (u.pathname === "/missing") return void res.writeHead(404).end("없음");
    if (u.pathname === "/late-title") {
      // 1.5MB 뒤에 제목: 앞 1MB만 읽으면 제목은 보이지 않는다
      res.write("<p>앞부분</p>");
      res.write("x".repeat(BIG + BIG / 2));
      return void res.end("<title>뒤 제목</title>");
    }
    if (u.pathname === "/endless") {
      // 빠르게 끝없이 보냄: 1MB에서 끊어야 돌아온다
      res.write("<title>끝없음</title>");
      const chunk = "y".repeat(64 * 1024);
      const pump = () => {
        while (res.write(chunk)) if (res.destroyed) return;
        res.once("drain", pump);
      };
      res.on("close", () => res.removeAllListeners("drain"));
      return void pump();
    }
    if (u.pathname === "/drip") {
      // 머리글은 바로, 본문은 조금씩 끝없이: 본문 읽기 중 시간 제한이 걸려야 한다
      res.writeHead(200, { "content-type": "text/html" });
      res.write("<title>찔끔</title>");
      const t = setInterval(() => {
        h.drips += 1;
        res.write("z");
      }, 20);
      res.on("close", () => clearInterval(t));
      return;
    }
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
  h.hits.length = 0;
  h.prompts.length = 0;
  h.drips = 0;
});

const mod = () => import("@/kits/threads/lib/ai/generator");
const pub = (path: string) => `http://a.pub.test:${port}${path}`;

// 무거운 모듈을 미리 불러 둔다(첫 시험이 불러오기 시간을 떠안아 바쁠 때 기본 5초를 넘던 흔들림 막기, BE-TEST-FLAKY-TIMING).
beforeAll(async () => {
  await import("@/kits/threads/lib/ai/generator");
}, 60_000);

describe("참고 주소 발췌: 공개 주소만, 시간·크기 제한", () => {
  it("정상 공개 주소는 예전과 같은 모양([제목] 본문 앞 400자, style·script 빼고 공백 하나로)", async () => {
    const { fetchUrlExcerpt } = await mod();
    expect(await fetchUrlExcerpt(pub("/ok"))).toBe("[몽골 여행] 몽골 여행 초원과 별");
  });

  it("내부 주소는 접속하지 않고 null(127.0.0.1·localhost·클라우드 메타데이터·사설 IP·http 아닌 것)", async () => {
    const { fetchUrlExcerpt } = await mod();
    for (const u of [`http://127.0.0.1:${port}/ok`, `http://localhost:${port}/ok`, "http://169.254.169.254/latest/meta-data/", "http://10.0.0.1/", "file:///etc/passwd"]) {
      expect(await fetchUrlExcerpt(u), u).toBeNull();
    }
    expect(h.hits).toEqual([]);
  });

  it("공개 주소가 내부 주소로 넘겨주면 따라가지 않고 null", async () => {
    const { fetchUrlExcerpt } = await mod();
    expect(await fetchUrlExcerpt(pub("/to-private"))).toBeNull();
    expect(h.hits).toEqual(["/to-private"]); // 내부 쪽(/ok)에는 접속 안 함
  });

  it("실패 응답(404)은 null", async () => {
    const { fetchUrlExcerpt } = await mod();
    expect(await fetchUrlExcerpt(pub("/missing"))).toBeNull();
  });

  it("본문은 앞 1MB까지만 읽는다: 1.5MB 뒤의 제목은 보이지 않음", async () => {
    const { fetchUrlExcerpt, REF_FETCH_MAX_BYTES } = await mod();
    expect(REF_FETCH_MAX_BYTES).toBe(BIG);
    const r = await fetchUrlExcerpt(pub("/late-title"));
    expect(r).not.toBeNull();
    expect(r).not.toContain("뒤 제목");
    expect(r!.startsWith("앞부분 xxx")).toBe(true);
  });

  it("빠르게 끝없이 오는 본문도 1MB에서 끊고 돌아온다(시간 제한 전에)", async () => {
    const { fetchUrlExcerpt } = await mod();
    const t0 = Date.now();
    const r = await fetchUrlExcerpt(pub("/endless"), 3000);
    expect(r?.startsWith("[끝없음] 끝없음 yyy")).toBe(true);
    expect(Date.now() - t0).toBeLessThan(2500);
  });

  it("머리글 뒤 본문이 찔끔찔끔 끝없이 오면 본문 읽기 중에 시간 제한으로 null, 접속도 끊음", async () => {
    const { fetchUrlExcerpt } = await mod();
    const t0 = Date.now();
    expect(await fetchUrlExcerpt(pub("/drip"), 300)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1500);
    const after = h.drips;
    await new Promise((r) => setTimeout(r, 150));
    expect(h.drips - after).toBeLessThanOrEqual(1); // 서버 쪽 보내기가 멈춤(접속 끊김)
  });
});

describe("readCapped: 조각 크기를 정한 본문으로 상한 확인", () => {
  /** 600KB 조각을 계속 내주는 본문. 몇 번 당겼는지와 끊김(cancel)을 기록 */
  function stream() {
    const s = { pulls: 0, cancelled: false };
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        s.pulls += 1;
        c.enqueue(new Uint8Array(600 * 1024).fill(0x61));
      },
      cancel() {
        s.cancelled = true;
      },
    }, { highWaterMark: 0 });
    return { res: new Response(body), s };
  }

  it("상한을 넘는 조각은 상한까지만 잘라 담고, 그 자리에서 본문을 끊는다", async () => {
    const { readCapped } = await mod();
    const { res, s } = stream();
    const text = await readCapped(res, BIG);
    expect(text.length).toBe(BIG); // 600KB + 424KB(잘림)
    expect(s.pulls).toBe(2);
    expect(s.cancelled).toBe(true);
  });

  it("상한 전에 끝나면 전부, utf-8 한글 그대로", async () => {
    const { readCapped } = await mod();
    expect(await readCapped(new Response("<title>한글 제목</title>"), BIG)).toBe("<title>한글 제목</title>");
  });
});

describe("글 만들기 흐름은 그대로", () => {
  it("공개 주소는 발췌가 붙고, 막힌 주소는 그 주소 줄만 남고 글은 계속 만든다", async () => {
    const { generatePostContent } = await mod();
    const r = await generatePostContent(
      { topic: "몽골", tone: "친근함", keywords: [], referenceUrls: [pub("/ok"), `http://127.0.0.1:${port}/ok`, "  "] },
      "00000000-0000-4000-8000-0000000000a1",
    );
    expect(r.content).toBe("만든 글");
    expect(h.prompts).toHaveLength(1);
    expect(h.prompts[0]).toContain(
      `\n참고 웹페이지 내용 및 링크:\n- ${pub("/ok")} (페이지 본문 요약: [몽골 여행] 몽골 여행 초원과 별)\n- http://127.0.0.1:${port}/ok`,
    );
    expect(h.hits).toEqual(["/ok"]);
  });
});
