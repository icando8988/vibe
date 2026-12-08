/**
 * 글감 수집 "주소로 수집"의 페이지 가져오기(BE-KITS-COLLECTOR-SAFEFETCH, Claude-master msg_87e1b21d87c4).
 * 블로그·쓰레드·인스타 키트의 collector.ts fetchHtml이 같은 바꿈을 받았는지 세 모듈에 같은 시험을 돌린다.
 * 예전: 그냥 fetch(내부 주소·넘겨주기 검사 없음), 시간 제한 없음, arrayBuffer()로 본문 전체.
 * 지금: safeFetch + 15초(본문까지) + 앞 5MB만. 목록 페이지 속 링크도 같은 함수를 지난다.
 * safe-fetch.test.ts와 같은 틀: 실제 undici·실제 fetch·로컬 http 서버(네트워크 없음), DNS는 흉내.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ hits: [] as string[], drips: 0, inserted: [] as unknown[], structured: [] as string[] }));

vi.mock("node:dns/promises", () => ({
  lookup: async (host: string) => {
    if (host === "evil.pub.test") return [{ address: "10.0.0.7", family: 4 }]; // 공개 도메인 안의 사설 주소 이름
    if (host.endsWith(".pub.test")) return [{ address: "8.8.8.8", family: 4 }];
    return [];
  },
}));

vi.mock("undici", async (importOriginal) => {
  const real = await importOriginal<typeof import("undici")>();
  type Cb = (err: Error | null, address: string, family: number) => void;
  type Lookup = (host: string, options: unknown, cb: Cb) => void;
  // 검사한 공개 주소에 고정된 접속을 로컬 서버로 돌린다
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

// 쓰레드 수집 동작 시험용(AI·DB·권한은 가짜)
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/kits/threads/lib/access", () => ({ requireProgramAccess: async () => ({ id: "00000000-0000-4000-8000-0000000000a1" }) }));
vi.mock("@/kits/threads/lib/apiKeys", () => ({ resolveApiKey: async () => null }));
vi.mock("@/kits/threads/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      insert: (rows: unknown) => {
        h.inserted.push(rows);
        return { select: async () => ({ data: [], error: null }) };
      },
    }),
  }),
}));
vi.mock("@/kits/threads/lib/ai/operatorJson", () => ({
  generateOperatorJson: async (_actor: string, _system: string, user: string) => {
    h.structured.push(user);
    return { candidates: [{ title: "후보", content: "후보 본문", keywords: [] }] };
  },
}));

const MB = 1024 * 1024;
const LONG = "몽골 초원의 밤하늘은 별이 쏟아질 듯 많고, 게르 앞에 앉아 바라보는 은하수는 평생 잊지 못할 풍경이 됩니다. ".repeat(3);
const EUCKR_HANGUL = Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]); // "한글"

let server: Server;
let port = 0;
beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    h.hits.push(`${(req.headers.host ?? "").split(":")[0]}${u.pathname}`);
    const p = u.pathname;
    if (p === "/article" || p.startsWith("/news/")) {
      res.setHeader("content-type", "text/html; charset=utf-8");
      return void res.end(`<html><body><nav>메뉴 잡음</nav><article>${p} ${LONG}</article><footer>꼬리 잡음</footer></body></html>`);
    }
    if (p === "/euckr") {
      res.setHeader("content-type", "text/html; charset=euc-kr");
      return void res.end(Buffer.concat([Buffer.from("<html><body><p>"), EUCKR_HANGUL, Buffer.from("</p></body></html>")]));
    }
    if (p === "/euckr-meta") {
      res.setHeader("content-type", "text/html");
      return void res.end(Buffer.concat([Buffer.from('<html><head><meta charset="euc-kr"></head><body><p>'), EUCKR_HANGUL, Buffer.from("</p></body></html>")]));
    }
    if (p === "/listing") {
      const host = req.headers.host;
      return void res.end(
        `<html><body>` +
          `<a href="http://a.pub.test:${port}/news/1234567">첫째 기사 제목</a>` +
          `<a href="http://evil.pub.test:${port}/news/2345678">둘째 기사 제목</a>` +
          `<a href="http://b.pub.test:${port}/news/3456789">셋째 기사 제목</a>` +
          `<a href="http://${host}/about">소개</a></body></html>`,
      );
    }
    if (p === "/to-private") return void res.writeHead(302, { location: `http://127.0.0.1:${port}/article` }).end();
    if (p === "/missing") return void res.writeHead(404).end("없음");
    if (p === "/big") {
      // 6MB: 앞 5MB만 받으면 끝표시는 보이지 않는다
      res.write("<html><body><p>앞부분</p>");
      res.write("x".repeat(6 * MB));
      return void res.end("<p>끝표시</p></body></html>");
    }
    if (p === "/drip") {
      res.writeHead(200, { "content-type": "text/html" });
      res.write("<html><body>");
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
  h.drips = 0;
  h.inserted.length = 0;
  h.structured.length = 0;
});

const pub = (path: string, host = "a.pub.test") => `http://${host}:${port}${path}`;

type Collector = {
  fetchUrlText(url: string, maxChars?: number): Promise<string>;
  fetchHtmlForLinks(url: string): Promise<string>;
  fetchHtml(url: string, timeoutMs?: number): Promise<string>;
  extractArticleLinks(html: string, pageUrl: string): { url: string; title: string }[];
  readCappedBytes(res: Response, max: number): Promise<Uint8Array>;
  FETCH_HTML_TIMEOUT_MS: number;
  FETCH_HTML_MAX_BYTES: number;
};
const KITS: [string, () => Promise<Collector>][] = [
  ["블로그", () => import("@/app/admin/automation/blog/_utils/ai/collector") as Promise<Collector>],
  ["쓰레드", () => import("@/kits/threads/lib/ai/collector") as Promise<Collector>],
  ["인스타", () => import("@/server/kit-instagram/lib/ai/collector") as Promise<Collector>],
];

// 무거운 모듈을 미리 불러 둔다(첫 시험이 불러오기 시간을 떠안아 바쁠 때 기본 5초를 넘던 흔들림 막기, BE-TEST-FLAKY-TIMING).
beforeAll(async () => {
  await import("@/app/admin/automation/blog/_utils/ai/collector");
  await import("@/kits/threads/lib/ai/collector");
  await import("@/server/kit-instagram/lib/ai/collector");
  await import("@/kits/threads/lib/actions/candidates");
}, 60_000);

describe.each(KITS)("%s 키트 collector", (_name, load) => {
  it("기본값: 15초, 5MB", async () => {
    const c = await load();
    expect(c.FETCH_HTML_TIMEOUT_MS).toBe(15_000);
    expect(c.FETCH_HTML_MAX_BYTES).toBe(5 * MB);
  });

  it("정상 공개 주소: 본문 뽑기 그대로(article 칸, 메뉴·꼬리 빠짐, 공백 하나로)", async () => {
    const c = await load();
    expect(await c.fetchUrlText(pub("/article"))).toBe(`/article ${LONG}`.replace(/\s+/g, " ").trim());
    expect(h.hits).toEqual(["a.pub.test/article"]);
  });

  it("인코딩 감지 그대로: Content-Type charset, 없으면 meta charset(euc-kr)", async () => {
    const c = await load();
    expect(await c.fetchUrlText(pub("/euckr"))).toBe("한글");
    expect(await c.fetchUrlText(pub("/euckr-meta"))).toBe("한글");
  });

  it("내부 주소는 접속하지 않고 오류(127.0.0.1·localhost·클라우드 메타데이터·사설 IP·http 아닌 것)", async () => {
    const c = await load();
    for (const u of [`http://127.0.0.1:${port}/article`, `http://localhost:${port}/article`, "http://169.254.169.254/latest/meta-data/", "http://10.0.0.1/", "file:///etc/passwd"]) {
      await expect(c.fetchUrlText(u), u).rejects.toThrow();
    }
    expect(h.hits).toEqual([]);
  });

  it("공개 주소가 내부 주소로 넘겨주면 따라가지 않고 오류", async () => {
    const c = await load();
    await expect(c.fetchHtmlForLinks(pub("/to-private"))).rejects.toThrow("내부·사설 네트워크 주소는 수집할 수 없습니다.");
    expect(h.hits).toEqual(["a.pub.test/to-private"]);
  });

  it("목록 페이지 속 링크도 같은 함수를 지나: 사설 주소를 가리키는 링크는 접속 없이 막히고 나머지는 그대로", async () => {
    const c = await load();
    const listing = pub("/listing");
    const links = c.extractArticleLinks(await c.fetchHtmlForLinks(listing), listing);
    expect(links.map((l) => new URL(l.url).hostname)).toEqual(["a.pub.test", "evil.pub.test", "b.pub.test"]);
    const got = await Promise.all(links.map((l) => c.fetchUrlText(l.url, 2500).then((t) => t.slice(0, 13), (e: Error) => `막힘: ${e.message}`)));
    expect(got).toEqual(["/news/1234567", "막힘: 내부·사설 네트워크 주소는 수집할 수 없습니다.", "/news/3456789"]);
    expect(h.hits.sort()).toEqual(["a.pub.test/listing", "a.pub.test/news/1234567", "b.pub.test/news/3456789"]);
  });

  it("실패 응답은 예전 문구 그대로", async () => {
    const c = await load();
    await expect(c.fetchUrlText(pub("/missing"))).rejects.toThrow("페이지를 가져오지 못했습니다. (404)");
  });

  it("본문은 앞 5MB까지만: 6MB 뒤 끝표시는 보이지 않고 앞부분은 그대로", async () => {
    const c = await load();
    const html = await c.fetchHtml(pub("/big"));
    expect(Buffer.byteLength(html)).toBe(5 * MB); // 바이트 기준(앞부분 한글은 글자당 3바이트)
    expect(html.startsWith("<html><body><p>앞부분</p>xxx")).toBe(true);
    expect(html).not.toContain("끝표시");
  });

  it("머리글 뒤 본문이 찔끔찔끔 끝없이 오면 본문 읽기 중 시간 제한으로 한국어 오류, 접속도 끊음", async () => {
    const c = await load();
    const t0 = Date.now();
    await expect(c.fetchHtml(pub("/drip"), 300)).rejects.toThrow("페이지를 가져오지 못했습니다. (시간 초과)");
    expect(Date.now() - t0).toBeLessThan(1500);
    const after = h.drips;
    await new Promise((r) => setTimeout(r, 150));
    expect(h.drips - after).toBeLessThanOrEqual(1);
  });

  it("readCappedBytes: 상한을 넘는 조각은 잘라 담고 그 자리에서 본문을 끊음", async () => {
    const c = await load();
    const s = { pulls: 0, cancelled: false };
    const body = new ReadableStream<Uint8Array>(
      {
        pull(ctl) {
          s.pulls += 1;
          ctl.enqueue(new Uint8Array(3 * MB));
        },
        cancel() {
          s.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const out = await c.readCappedBytes(new Response(body), 5 * MB);
    expect(out.length).toBe(5 * MB);
    expect(s.pulls).toBe(2);
    expect(s.cancelled).toBe(true);
  });
});

describe("쓰레드 수집 동작(collectFromHttpAction): 목록 속 사설 주소 링크는 빠지고 나머지로 후보를 만든다", () => {
  it("목록 → 링크 셋 중 evil만 막힘, 후보 만들기와 저장은 그대로", async () => {
    const { collectFromHttpAction } = await import("@/kits/threads/lib/actions/candidates");
    const fd = new FormData();
    fd.set("url", pub("/listing"));
    expect(await collectFromHttpAction({}, fd)).toEqual({ success: true, count: 1 });
    expect(h.hits.sort()).toEqual(["a.pub.test/listing", "a.pub.test/news/1234567", "b.pub.test/news/3456789"]);
    expect(h.structured).toHaveLength(1);
    expect(h.structured[0]).toContain("첫째 기사 제목");
    expect(h.structured[0]).toContain("셋째 기사 제목");
    expect(h.structured[0]).not.toContain("둘째 기사 제목");
    expect(h.inserted).toHaveLength(1);
  });

  it("넣은 주소가 내부 주소면 접속 없이 오류 문구를 돌려줌", async () => {
    const { collectFromHttpAction } = await import("@/kits/threads/lib/actions/candidates");
    const fd = new FormData();
    fd.set("url", `http://127.0.0.1:${port}/article`);
    expect(await collectFromHttpAction({}, fd)).toEqual({ error: "내부·사설 네트워크 주소는 수집할 수 없습니다." });
    expect(h.hits).toEqual([]);
    expect(h.inserted).toEqual([]);
  });
});
