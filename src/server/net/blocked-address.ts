/**
 * 서버가 대신 가져오는 주소의 내부·사설·예약 대역 판정(공용). BE-PRIVATE-ADDR-POLICY-UNIFY(Claude-master msg_0d87d5a4a4cf).
 * 배포 쓰레드 safe-fetch.ts에 있던 판정을 글자 그대로 옮겼고, 카드뉴스 safeFetch(인스타 수집, 쓰레드 참고 주소, 세 키트 글감 수집)도 이것을 쓴다.
 * IPv6는 공개 인터넷 대역(2000::/3)만 허용하는 허용 목록 방식이다. 접속 방식(프로토콜, 포트, 넘김, 크기)은 부르는 쪽이 정한다.
 */
import net from "node:net";

export function v4Blocked(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const a = p[0] ?? 0;
  const b = p[1] ?? 0;
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && p[2] === 0) ||
    (a === 192 && b === 0 && p[2] === 2) ||
    (a === 192 && b === 88 && p[2] === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && p[2] === 100) ||
    (a === 203 && b === 0 && p[2] === 113)
  );
}

/** IPv6 글자를 16비트 여덟 칸으로 푼다(:: 줄임, 끝의 점 표기 IPv4 포함). 못 풀면 null. 영역 표시(%)가 있으면 null. */
export function parseIPv6(ip: string): number[] | null {
  let s = ip.toLowerCase();
  if (s.includes("%") || !/^[0-9a-f:.]+$/.test(s)) return null;
  const tail: number[] = [];
  const dot = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dot) {
    const p = (dot[2] ?? "").split(".").map(Number);
    if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    tail.push(((p[0] ?? 0) << 8) | (p[1] ?? 0), ((p[2] ?? 0) << 8) | (p[3] ?? 0));
    s = (dot[1] ?? "").endsWith("::") ? (dot[1] ?? "") : (dot[1] ?? "").slice(0, -1);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const part = (x: string | undefined) => (x === undefined || x === "" ? [] : x.split(":"));
  const head = part(halves[0]);
  const back = part(halves[1]);
  if ([...head, ...back].some((h) => !/^[0-9a-f]{1,4}$/.test(h))) return null;
  const known = head.length + back.length + tail.length;
  if (halves.length === 1 ? known !== 8 : known > 7) return null;
  const zeros = new Array<number>(8 - known).fill(0);
  return [...head.map((h) => parseInt(h, 16)), ...(halves.length === 2 ? zeros : []), ...back.map((h) => parseInt(h, 16)), ...tail];
}

/**
 * 막아야 하는 IP인가. 알아볼 수 없는 값도 막는다.
 * IPv6는 공개 인터넷 대역(2000::/3)만 허용하는 허용 목록 방식이다. 그 안에서도 IPv4를 감싸거나 숨길 수 있는 대역과 문서용 대역을 막는다.
 * IPv4를 품은 IPv6(::ffff:0:0/96, ::/96, ::ffff:0:0:0/96, 64:ff9b::/96)는 16진수 꼴이든 점 꼴이든 모두 막는다(검수 TESTER-THREADS-T1-QA 결함 1).
 */
export function isBlockedAddress(ip: string): boolean {
  const kind = net.isIP(ip);
  if (kind === 4) return v4Blocked(ip);
  if (kind !== 6) return true;
  const h = parseIPv6(ip);
  if (!h || h.length !== 8) return true;
  const [h0 = 0, h1 = 0] = h;
  if ((h0 & 0xe000) !== 0x2000) return true; // 2000::/3 밖(::, ::1, ::ffff:x, fc00::/7, fe80::/10, fec0::/10, ff00::/8, 64:ff9b::, 100:: 등) 전부
  if (h0 === 0x2001 && h1 < 0x0200) return true; // 2001::/23 IETF 용도(Teredo 2001::/32, 시험용, ORCHID 포함)
  if (h0 === 0x2001 && h1 === 0x0db8) return true; // 문서용
  if (h0 === 0x2002) return true; // 6to4(안쪽 IPv4를 숨길 수 있음)
  if (h0 === 0x3fff && h1 < 0x1000) return true; // 3fff::/20 문서용
  return false;
}
