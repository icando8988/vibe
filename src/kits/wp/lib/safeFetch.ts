import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent } from "undici";

// 외부 웹페이지를 대신 가져오는 API(크롤링·미리보기·이미지)가 서버 내부망·사설 주소로
// 요청을 보내지 못하게 막는다(SSRF 방지). 리디렉트도 한 번씩 다시 검사한다.

const MAX_REDIRECTS = 5;

function isPrivateIPv4(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number);
  if (a === undefined || b === undefined || c === undefined) return true;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    // 특수 대역은 192.0.0.0/24·192.0.2.0/24뿐이다(192.0.64.0/18 등은 공개 호스트).
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIP(ip: string): boolean {
  if (isIP(ip) === 4) return isPrivateIPv4(ip);
  if (isIP(ip) !== 6) return true;
  const v6 = new URL(`http://[${ip}]/`).hostname.slice(1, -1).toLowerCase();
  if (v6.startsWith("::ffff:")) {
    // URL은 ::ffff:127.0.0.1도 ::ffff:7f00:1로 정규화한다.
    const [high, low, extra] = v6.slice(7).split(":").map((part) => parseInt(part, 16));
    if (high === undefined || low === undefined || extra !== undefined || !Number.isFinite(high) || !Number.isFinite(low)) return true;
    return isPrivateIPv4([high >> 8, high & 255, low >> 8, low & 255].join("."));
  }
  if (v6.startsWith("::")) return true;
  // 일반 공개 주소(2000::/3)만 허용하고, 그 안의 변환·문서용 대역(6to4·Teredo·2001:db8)은 막는다.
  const [head = "", next] = v6.split(":");
  const first = parseInt(head, 16);
  const second = parseInt(next || "0", 16);
  if (!(first >= 0x2000 && first <= 0x3fff)) return true;
  return first === 0x2002 || (first === 0x2001 && (second === 0 || second === 0xdb8));
}

export class BlockedUrlError extends Error {}

// 2026-12-09 (SUBM-20261209-74): 리디렉트를 직접 따라가므로 fetch 표준이 해 주던 정리를 여기서 한다.
// 다른 출처(origin)로 넘어가면 인증·쿠키 헤더를 지우고(예: 워드프레스 Basic 인증이 다른 호스트로 새지 않게),
// 303이거나 POST의 301·302면 GET으로 바꾸고 본문과 본문 헤더를 버린다. 같은 출처의 307·308은 그대로 다시 보낸다.
const CROSS_ORIGIN_DROP = ["authorization", "proxy-authorization", "cookie", "x-api-key"];
const BODY_HEADERS = ["content-type", "content-length", "content-encoding", "content-language", "content-location"];

/** 리디렉트 다음 요청에 쓸 설정. 원래 init은 바꾸지 않는다. */
export function redirectInit(init: RequestInit, from: URL, to: URL, status: number): RequestInit {
  const next: RequestInit = { ...init };
  const method = (init.method ?? "GET").toUpperCase();
  const toGet = status === 303 ? method !== "GET" && method !== "HEAD" : (status === 301 || status === 302) && method === "POST";
  const crossOrigin = from.origin !== to.origin;
  if (!toGet && !crossOrigin) return next;
  const headers = new Headers(init.headers);
  if (toGet) {
    next.method = "GET";
    delete next.body;
    for (const name of BODY_HEADERS) headers.delete(name);
  }
  if (crossOrigin) for (const name of CROSS_ORIGIN_DROP) headers.delete(name);
  next.headers = headers;
  return next;
}

/** http/https 공개 주소인지 확인하고 URL 객체를 돌려준다. 아니면 BlockedUrlError. */
export async function assertPublicUrl(raw: string): Promise<URL> {
  return (await resolvePublicUrl(raw)).url;
}

async function resolvePublicUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError("올바른 URL 형식이 아닙니다.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BlockedUrlError("http 또는 https 주소만 사용할 수 있습니다.");
  }
  if (url.username || url.password) {
    throw new BlockedUrlError("인증 정보가 포함된 URL은 수집할 수 없습니다.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new BlockedUrlError("내부 주소는 수집할 수 없습니다.");
  }
  const addresses = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : await lookup(host, { all: true }).catch(() => []);
  if (addresses.length === 0) {
    throw new BlockedUrlError("주소를 찾을 수 없습니다. 도메인을 확인해주세요.");
  }
  if (addresses.some((value) => isPrivateIP(value.address))) {
    throw new BlockedUrlError("내부·사설 네트워크 주소는 수집할 수 없습니다.");
  }
  return { url, addresses };
}

/**
 * 공개 주소만 허용하는 fetch. 리디렉트를 직접 따라가며 매번 주소를 검사한다.
 * extraCheck: 프로그램만의 추가 규칙(예: 포트 제한). 요청마다 불리며, 던지면 요청하지 않는다.
 */
export async function safeFetch(raw: string, init: RequestInit = {}, extraCheck?: (url: URL) => void): Promise<{ response: Response; finalUrl: URL }> {
  let current = raw;
  let currentInit = init;
  const signal = init.signal ?? AbortSignal.timeout(20_000);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const { url, addresses } = await resolvePublicUrl(current);
    extraCheck?.(url);
    const pinned = addresses.find((value) => value.family === 4) ?? addresses[0];
    if (!pinned) throw new BlockedUrlError("연결할 공개 주소가 없습니다.");
    // fetch가 DNS를 다시 조회하면 검사 뒤 사설 IP로 바꾸는 rebinding이 가능하다.
    // 원래 hostname/TLS 검증은 유지하고 연결의 lookup만 검사한 주소에 고정한다.
    const dispatcher = new Agent({ connect: {
      autoSelectFamily: false,
      lookup: (_hostname, _options, callback) => callback(null, pinned.address, pinned.family),
    } });
    let response: Response;
    try {
      const options = { ...currentInit, signal, redirect: "manual" as const, dispatcher };
      response = await fetch(url, options);
    } finally {
      // close는 이미 받은 응답 본문을 소비할 때까지 기다리므로 여기서 await하지 않는다.
      void dispatcher.close().catch(() => {});
    }
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      const next = new URL(location, url);
      currentInit = redirectInit(currentInit, url, next, response.status);
      current = next.href;
      continue;
    }
    return { response, finalUrl: url };
  }
  throw new BlockedUrlError("리디렉트가 너무 많습니다.");
}
