/**
 * 공개 주소 안전 읽기(쓰레드 자동화 T1 글감 수집). 계약: BE-THREADS-AUTOMATION-CONTRACT-20261203-CC-BACKEND-01.md 4절.
 * - https만, 443 포트만, 사용자정보 없는 주소만.
 * - 내부·사설·예약 대역은 주소 글자에서 한 번, **실제 연결할 때 DNS 풀이 결과에서 다시** 막는다(lookup 갈고리, 풀이 뒤 바꿔치기 방지).
 * - 넘김은 최대 3번이고 매번 같은 검사를 다시 한다. 응답은 1MB, 전체 10초 제한. HTML·RSS·XML만.
 */
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import https from "node:https";
import net from "node:net";
import { isBlockedAddress } from "@/server/net/blocked-address";

export type PublicFetchOutcome =
  | { ok: true; body: string; contentType: string; finalUrl: string }
  | { ok: false; reason: "blocked" | "fetch_failed" | "not_text" };

export const FETCH_LIMITS = Object.freeze({ maxBytes: 1_000_000, timeoutMs: 10_000, maxRedirects: 3 });
const TEXT_TYPE_RE = /\b(text\/html|application\/xhtml\+xml|application\/(rss|atom)\+xml|application\/xml|text\/xml)\b/i;

// 주소 판정은 공용 파일로 옮겼다(BE-PRIVATE-ADDR-POLICY-UNIFY). 기존 가져오는 곳을 위해 다시 내보낸다.
export { isBlockedAddress, parseIPv6 } from "@/server/net/blocked-address";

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
