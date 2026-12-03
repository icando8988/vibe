/**
 * 공개 주소 안전 읽기(쓰레드 자동화 T1 글감 수집). 계약: BE-THREADS-AUTOMATION-CONTRACT-20261203-CC-BACKEND-01.md 4절.
 * - https만, 443 포트만, 사용자정보 없는 주소만.
 * - 내부·사설·예약 대역은 주소 글자에서 한 번, **실제 연결할 때 DNS 풀이 결과에서 다시** 막는다(lookup 갈고리, 풀이 뒤 바꿔치기 방지).
 * - 넘김은 최대 3번이고 매번 같은 검사를 다시 한다. 응답은 1MB, 전체 10초 제한. HTML·RSS·XML만.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import https from "node:https";
import net from "node:net";

export type PublicFetchOutcome =
  | { ok: true; body: string; contentType: string; finalUrl: string }
  | { ok: false; reason: "blocked" | "fetch_failed" | "not_text" };

export const FETCH_LIMITS = Object.freeze({ maxBytes: 1_000_000, timeoutMs: 10_000, maxRedirects: 3 });
const TEXT_TYPE_RE = /\b(text\/html|application\/xhtml\+xml|application\/(rss|atom)\+xml|application\/xml|text\/xml)\b/i;

function v4Blocked(ip: string): boolean {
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

/** 주소 글자만으로 하는 1차 검사. 통과하면 정규화된 URL. */
export function checkPublicUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  if (u.port !== "" && u.port !== "443") return null;
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "" || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return null;
  if (net.isIP(host) && isBlockedAddress(host)) return null;
  if (!net.isIP(host) && !host.includes(".")) return null; // 점 없는 이름(사내 이름) 거절
  return u;
}

type Resolver = (hostname: string, cb: (err: NodeJS.ErrnoException | null, addrs: LookupAddress[]) => void) => void;
const systemResolver: Resolver = (hostname, cb) => dnsLookup(hostname, { all: true, verbatim: true }, (err, addrs) => cb(err, (addrs ?? []) as LookupAddress[]));

/** 연결 직전 DNS 풀이 결과를 검사하는 lookup. 하나라도 막힌 대역이면 연결하지 않는다. */
export function createSafeLookup(resolve: Resolver = systemResolver): net.LookupFunction {
  const fn = (hostname: string, options: { all?: boolean } | number | undefined, cb: (...args: unknown[]) => void) => {
    const all = typeof options === "object" && options !== null && options.all === true;
    resolve(hostname, (err, addrs) => {
      if (err) return cb(err);
      if (addrs.length === 0 || addrs.some((a) => isBlockedAddress(a.address))) {
        const e = Object.assign(new Error("blocked address"), { code: "EBLOCKED" });
        return cb(e);
      }
      if (all) return cb(null, addrs);
      const first = addrs[0] as LookupAddress;
      return cb(null, first.address, first.family);
    });
  };
  return fn as unknown as net.LookupFunction;
}

function decode(buf: Buffer, contentType: string): string {
  let charset = /charset=([^;]+)/i.exec(contentType)?.[1]?.trim().toLowerCase();
  if (!charset) charset = /<meta[^>]+charset=["']?([a-zA-Z0-9_-]+)/i.exec(buf.subarray(0, 2000).toString("latin1"))?.[1]?.toLowerCase();
  if (!charset) charset = /<\?xml[^>]+encoding=["']([a-zA-Z0-9_-]+)/i.exec(buf.subarray(0, 200).toString("latin1"))?.[1]?.toLowerCase();
  try {
    return new TextDecoder(charset || "utf-8").decode(buf);
  } catch {
    return new TextDecoder("utf-8").decode(buf);
  }
}

type OneHop = { kind: "body"; body: string; contentType: string } | { kind: "redirect"; location: string } | { kind: "fail"; reason: "blocked" | "fetch_failed" | "not_text" };

function requestOnce(url: URL, lookup: net.LookupFunction, deadline: number): Promise<OneHop> {
  return new Promise((resolve) => {
    const left = deadline - Date.now();
    if (left <= 0) return resolve({ kind: "fail", reason: "fetch_failed" });
    let settled = false;
    const done = (v: OneHop) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(v);
      }
    };
    const req = https.get(
      url,
      { lookup, headers: { "user-agent": "Mozilla/5.0 (compatible; AutopostTopicCollector/1.0)", accept: "text/html,application/rss+xml,application/atom+xml,application/xml;q=0.9,*/*;q=0.1" } },
      (res) => {
        const code = res.statusCode ?? 0;
        if (code >= 300 && code < 400 && typeof res.headers.location === "string") {
          res.resume();
          return done({ kind: "redirect", location: res.headers.location });
        }
        const ct = String(res.headers["content-type"] ?? "");
        if (code !== 200) {
          res.resume();
          return done({ kind: "fail", reason: "fetch_failed" });
        }
        if (!TEXT_TYPE_RE.test(ct)) {
          res.resume();
          return done({ kind: "fail", reason: "not_text" });
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          if (size >= FETCH_LIMITS.maxBytes) return;
          const room = FETCH_LIMITS.maxBytes - size;
          chunks.push(c.length > room ? c.subarray(0, room) : c);
          size += Math.min(c.length, room);
          if (size >= FETCH_LIMITS.maxBytes) {
            done({ kind: "body", body: decode(Buffer.concat(chunks), ct), contentType: ct });
            req.destroy();
          }
        });
        res.on("end", () => done({ kind: "body", body: decode(Buffer.concat(chunks), ct), contentType: ct }));
        res.on("error", () => done({ kind: "fail", reason: "fetch_failed" }));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      done({ kind: "fail", reason: "fetch_failed" });
    }, left);
    req.on("error", (e: NodeJS.ErrnoException) => done({ kind: "fail", reason: e.code === "EBLOCKED" ? "blocked" : "fetch_failed" }));
  });
}

/** 넘김(Location) 다음 주소. 상대 주소를 풀고 1차 검사를 다시 한다. 막히면 null. */
export function redirectTarget(location: string, base: URL): URL | null {
  try {
    return checkPublicUrl(new URL(location, base).toString());
  } catch {
    return null;
  }
}

/** 공개 주소를 읽는다. 내부 대역·넘김 초과·글 아닌 응답은 실패로 돌려준다(예외를 던지지 않음). */
export async function fetchPublicText(raw: string, lookup: net.LookupFunction = createSafeLookup()): Promise<PublicFetchOutcome> {
  let url = checkPublicUrl(raw);
  if (!url) return { ok: false, reason: "blocked" };
  const deadline = Date.now() + FETCH_LIMITS.timeoutMs;
  for (let hop = 0; hop <= FETCH_LIMITS.maxRedirects; hop++) {
    const r = await requestOnce(url, lookup, deadline);
    if (r.kind === "fail") return { ok: false, reason: r.reason };
    if (r.kind === "body") return { ok: true, body: r.body, contentType: r.contentType, finalUrl: url.toString() };
    const next = redirectTarget(r.location, url);
    if (!next) return { ok: false, reason: "blocked" };
    url = next;
  }
  return { ok: false, reason: "fetch_failed" };
}
