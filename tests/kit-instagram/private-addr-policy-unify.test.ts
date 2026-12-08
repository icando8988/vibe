/**
 * 사설 주소 판정 통합(BE-PRIVATE-ADDR-POLICY-UNIFY, Claude-master msg_0d87d5a4a4cf).
 * 1. 카드뉴스 safeFetch가 배포 쓰레드와 같은 공용 판정(2000::/3 허용 목록)을 쓴다: 새로 막힘·새로 통과·그대로.
 * 2. 두 쪽 판정이 주소마다 같다.
 * 3. 배포 쓰레드 쪽 판정은 예전(29f1b483)과 같다(기댓값 표는 옛 함수로 직접 뽑아 맞춘 것).
 * 접속 방식(http 허용, 포트, 넘김)은 그대로라 여기서는 주소 판정만 본다. 네트워크 없음, DNS는 흉내.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("node:dns/promises", () => ({
  lookup: async (host: string) => {
    if (host === "nat64-public.test") return [{ address: "64:ff9b::808:808", family: 6 }];
    if (host === "teredo.test") return [{ address: "2001:0:4136:e378:8000:63bf:3fff:fdd2", family: 6 }];
    if (host === "doc4.test") return [{ address: "198.51.100.7", family: 4 }];
    if (host === "icann.test") return [{ address: "192.0.43.10", family: 4 }];
    return [];
  },
}));

const kit = () => import("@/server/kit-instagram/lib/cardnews/safeFetch");
const kitBlocks = async (ip: string) => {
  const { assertPublicUrl } = await kit();
  const host = ip.includes(":") ? `[${ip}]` : ip;
  return assertPublicUrl(`http://${host}/`).then(() => false, () => true);
};

const NEWLY_BLOCKED = [
  "64:ff9b::808:808", // NAT64 안 공개 IPv4
  "2002:808:808::1", // 6to4 안 공개 IPv4
  "2001:0:4136:e378:8000:63bf:3fff:fdd2", // Teredo
  "2001:100::1", // 2001::/23 IETF 용도
  "2001:db8::1", // 문서용
  "3fff::1", // 문서용 3fff::/20
  "fec0::1", // 옛 사이트 지역
  "100::1", // 버림용 100::/64
  "4000::1", // 2000::/3 밖
  "192.88.99.1",
  "198.51.100.7",
  "203.0.113.10",
];
const NEWLY_ALLOWED = ["192.0.1.1", "192.0.43.10", "192.0.255.1"];
const STILL_BLOCKED = ["192.0.0.1", "192.0.2.1", "10.0.0.1", "127.0.0.1", "169.254.169.254", "::1", "::ffff:127.0.0.1", "fd00::1", "fe80::1", "ff02::1", "64:ff9b::a00:1", "2002:a00:1::"];
const STILL_ALLOWED = ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "2001:4860:4860::8888", "2404:6800:4004:80a::200e"];

// 무거운 모듈을 미리 불러 둔다(첫 시험이 불러오기 시간을 떠안아 바쁠 때 기본 5초를 넘던 흔들림 막기, BE-TEST-FLAKY-TIMING).
beforeAll(async () => {
  await import("@/server/kit-instagram/lib/cardnews/safeFetch");
  await import("@/server/distribution/automation/threads/safe-fetch");
  await import("@/server/net/blocked-address");
}, 60_000);

describe("카드뉴스 safeFetch: 공용 판정으로 바뀐 동작", () => {
  it.each(NEWLY_BLOCKED)("새로 막힘 %s", async (ip) => expect(await kitBlocks(ip)).toBe(true));
  it.each(NEWLY_ALLOWED)("새로 통과(192.0.0.0/16 중 진짜 공개 주소) %s", async (ip) => expect(await kitBlocks(ip)).toBe(false));
  it.each(STILL_BLOCKED)("그대로 막힘 %s", async (ip) => expect(await kitBlocks(ip)).toBe(true));
  it.each(STILL_ALLOWED)("그대로 통과 %s", async (ip) => expect(await kitBlocks(ip)).toBe(false));

  it("DNS가 돌려준 주소도 같은 판정(NAT64 공개·Teredo·문서용은 막힘, 192.0.43.10은 통과), 오류 문구는 예전 그대로", async () => {
    const { assertPublicUrl } = await kit();
    for (const h of ["nat64-public.test", "teredo.test", "doc4.test"]) {
      await expect(assertPublicUrl(`http://${h}/`), h).rejects.toThrow("내부·사설 네트워크 주소는 수집할 수 없습니다.");
    }
    expect((await assertPublicUrl("http://icann.test:8080/")).port).toBe("8080"); // 접속 방식(http·다른 포트)은 그대로
  });
});

describe("두 쪽 판정이 같고, 배포 쓰레드 쪽은 예전과 같음", () => {
  it("배포 쓰레드 safe-fetch가 내보내는 판정은 공용 판정 그 자체", async () => {
    const shared = await import("@/server/net/blocked-address");
    const threads = await import("@/server/distribution/automation/threads/safe-fetch");
    expect(threads.isBlockedAddress).toBe(shared.isBlockedAddress);
    expect(threads.parseIPv6).toBe(shared.parseIPv6);
  });

  // 옛 배포 쓰레드 함수(29f1b483 safe-fetch.ts)로 뽑은 기댓값
  const OLD_THREADS: Array<[string, boolean]> = [
    ...NEWLY_BLOCKED.map((ip) => [ip, true] as [string, boolean]),
    ...NEWLY_ALLOWED.map((ip) => [ip, false] as [string, boolean]),
    ...STILL_BLOCKED.map((ip) => [ip, true] as [string, boolean]),
    ...STILL_ALLOWED.map((ip) => [ip, false] as [string, boolean]),
    ["64:ff9b::10.0.0.1", true],
    ["fe80::1%eth0", true],
    ["not-an-ip", true],
  ];
  it.each(OLD_THREADS)("배포 쓰레드 판정 그대로 %s → %s", async (ip, blocked) => {
    const { isBlockedAddress } = await import("@/server/distribution/automation/threads/safe-fetch");
    expect(isBlockedAddress(ip)).toBe(blocked);
  });

  it("카드뉴스 판정 = 배포 쓰레드 판정(주소 표 전체)", async () => {
    const { isBlockedAddress } = await import("@/server/net/blocked-address");
    for (const ip of [...NEWLY_BLOCKED, ...NEWLY_ALLOWED, ...STILL_BLOCKED, ...STILL_ALLOWED]) {
      expect(await kitBlocks(ip), ip).toBe(isBlockedAddress(ip));
    }
  });

  it("배포 쓰레드 접속 방식도 그대로(https·443만, 점 없는 이름 거절)", async () => {
    const { checkPublicUrl } = await import("@/server/distribution/automation/threads/safe-fetch");
    expect(checkPublicUrl("http://8.8.8.8/")).toBeNull();
    expect(checkPublicUrl("https://8.8.8.8:8443/")).toBeNull();
    expect(checkPublicUrl("https://intranet/")).toBeNull();
    expect(checkPublicUrl("https://8.8.8.8/")?.hostname).toBe("8.8.8.8");
  });
});
