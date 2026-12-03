import { describe, expect, it } from "vitest";
import { checkPublicUrl, createSafeLookup, isBlockedAddress } from "@/server/distribution/automation/threads/safe-fetch";

describe("막는 주소", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.10", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
    "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:7f00:1::", "not-an-ip",
  ])("%s는 막는다", (ip) => expect(isBlockedAddress(ip)).toBe(true));

  // ::ffff:8.8.8.8 같은 IPv4 품은 IPv6는 공개 주소여도 막는다(허용 목록 방식, 검수 결함 1 보완). DNS는 IPv4를 family 4로 돌려준다.
  it.each(["8.8.8.8", "172.32.0.1", "1.1.1.1", "2606:4700:4700::1111"])("%s는 허용", (ip) => expect(isBlockedAddress(ip)).toBe(false));
});

describe("주소 글자 검사", () => {
  it.each([
    "http://example.com/feed", "https://user:pw@example.com/", "https://example.com:8443/", "https://localhost/", "https://a.localhost/",
    "https://127.0.0.1/", "https://[::1]/", "https://intranet/", "https://printer.local/", "https://x.internal/", "ftp://example.com", "아무 글",
  ])("%s는 거절", (u) => expect(checkPublicUrl(u)).toBeNull());

  it("공개 https 주소는 통과", () => {
    expect(checkPublicUrl("https://news.example.com/rss?x=1")?.hostname).toBe("news.example.com");
    expect(checkPublicUrl("https://example.com:443/a")).not.toBeNull();
  });
});

describe("연결 직전 DNS 검사", () => {
  const run = (addrs: { address: string; family: number }[], all = false) =>
    new Promise<{ err: unknown; rest: unknown[] }>((resolve) => {
      const lookup = createSafeLookup((_h, cb) => cb(null, addrs));
      (lookup as unknown as (h: string, o: object, cb: (e: unknown, ...r: unknown[]) => void) => void)("x.example", { all }, (err, ...rest) => resolve({ err, rest }));
    });

  it("풀이 결과 중 하나라도 내부 대역이면 연결하지 않는다(EBLOCKED)", async () => {
    const r = await run([{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.5", family: 4 }]);
    expect((r.err as { code?: string }).code).toBe("EBLOCKED");
  });

  it("빈 결과도 막는다", async () => {
    expect(((await run([])).err as { code?: string }).code).toBe("EBLOCKED");
  });

  it("공개 주소면 첫 주소(또는 전체)를 넘긴다", async () => {
    expect(await run([{ address: "93.184.216.34", family: 4 }])).toEqual({ err: null, rest: ["93.184.216.34", 4] });
    expect((await run([{ address: "93.184.216.34", family: 4 }], true)).rest[0]).toEqual([{ address: "93.184.216.34", family: 4 }]);
  });
});

// 검수 TESTER-THREADS-T1-QA-20261203 결함 1: IPv4를 품은 IPv6의 16진수 꼴, 옛 사이트 지역, Teredo 등 우회
import { fetchPublicText, parseIPv6, redirectTarget } from "@/server/distribution/automation/threads/safe-fetch";

describe("IPv6 완전 해석", () => {
  it.each([
    ["::", [0, 0, 0, 0, 0, 0, 0, 0]],
    ["::1", [0, 0, 0, 0, 0, 0, 0, 1]],
    ["::ffff:7f00:1", [0, 0, 0, 0, 0, 0xffff, 0x7f00, 1]],
    ["::ffff:127.0.0.1", [0, 0, 0, 0, 0, 0xffff, 0x7f00, 1]],
    ["2001:db8::8:800:200c:417a", [0x2001, 0xdb8, 0, 0, 8, 0x800, 0x200c, 0x417a]],
    ["2606:4700:4700::1111", [0x2606, 0x4700, 0x4700, 0, 0, 0, 0, 0x1111]],
    ["1:2:3:4:5:6:7:8", [1, 2, 3, 4, 5, 6, 7, 8]],
  ])("%s", (ip, out) => expect(parseIPv6(ip)).toEqual(out));

  it.each(["1:2:3:4:5:6:7", "1::2::3", "fe80::1%eth0", "12345::", "g::1", "::1.2.3.256"])("%s는 못 풂(null)", (ip) => expect(parseIPv6(ip)).toBeNull());
});

describe("IPv4를 품은 IPv6와 특수 대역 차단", () => {
  it.each([
    "::ffff:7f00:1", "::ffff:a9fe:a9fe", "::ffff:a00:1", "::ffff:c0a8:1", "::7f00:1", "::127.0.0.1", "::ffff:0:7f00:1", "0:0:0:0:0:ffff:7f00:1",
    "64:ff9b::7f00:1", "64:ff9b:1::1", "fec0::1", "2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001:2::1", "2001:10::1",
    "3fff::1", "100::1", "::ffff:808:808",
  ])("%s는 막는다", (ip) => expect(isBlockedAddress(ip)).toBe(true));

  it.each(["2606:4700:4700::1111", "2404:6800:4004:80a::200e", "2001:4860:4860::8888"])("공개 %s는 허용", (ip) => expect(isBlockedAddress(ip)).toBe(false));

  it.each([
    "https://[::ffff:127.0.0.1]/", "https://[::ffff:7f00:1]/", "https://[::ffff:169.254.169.254]/latest", "https://[::ffff:10.0.0.1]/",
    "https://[::127.0.0.1]/", "https://[fec0::1]/", "https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/", "https://0x7f.1/", "https://2130706433/",
    "https://[::ffff:192.88.99.1]/",
  ])("주소 %s는 1차 검사에서 거절", (u) => expect(checkPublicUrl(u)).toBeNull());

  it("넘김 다음 주소도 같은 검사(상대 주소 포함)", () => {
    const base = new URL("https://news.example.com/list");
    expect(redirectTarget("https://[::ffff:127.0.0.1]/admin", base)).toBeNull();
    expect(redirectTarget("http://news.example.com/a", base)).toBeNull();
    expect(redirectTarget("//[::ffff:a00:1]/", base)).toBeNull();
    expect(redirectTarget("/a/12345", base)?.toString()).toBe("https://news.example.com/a/12345");
    expect(redirectTarget("https:///", base)).toBeNull();
  });

  it("IP 글자 주소는 연결을 시도하지 않고 blocked(DNS 갈고리도 안 부름)", async () => {
    let calls = 0;
    const lookup = ((_h: string, _o: unknown, cb: (e: Error) => void) => { calls++; cb(new Error("x")); }) as never;
    for (const u of ["https://[::ffff:127.0.0.1]/", "https://[::ffff:7f00:1]/", "https://127.0.0.1/"]) {
      expect(await fetchPublicText(u, lookup)).toEqual({ ok: false, reason: "blocked" });
    }
    expect(calls).toBe(0);
  });
});
