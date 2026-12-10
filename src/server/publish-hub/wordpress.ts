/**
 * 발행 허브 H2 — 워드프레스 어댑터(순수 의존성 주입, 시험 대상). 설계 9절.
 * - REST API + 응용 프로그램 비밀번호 Basic 인증(https만). fetch는 밖에서 넣는다(시험은 가짜 서버, 이 모듈은 process.env를 읽지 않음).
 * - 리디렉션은 따르지 않는다(인증 머리글이 다른 주소로 가지 않게). 주소는 https 도메인만(IP·localhost 거절).
 * - 중복 막기: 글마다 고정 슬러그 `wo-<줄 번호 앞 12자>`(다시 보내기가 다른 날이어도 같음). 마지막 요청 전에 그 슬러그로 먼저 찾아 있으면 표시만 하고 그 글을 결과로(다시 보내지 않음).
 * - 마지막 게시 요청 = POST /wp/v2/posts. 그 직전에 markFinal()(DB publish_hub_mark_final 커밋)이 ok여야 보낸다.
 *   응답 2xx = 올라감, 4xx = 거절(실패), 5xx·끊김·시간 초과 = 모름(사람 확인). 자동 재시도 없음.
 * - 사진 올리기·태그 찾기/만들기는 마지막 요청이 아니다(실패하면 보내기 전 실패, 다시 해도 됨).
 * - 비밀번호·인증 머리글은 결과·오류 문장·로그에 싣지 않는다.
 */
import type { HubImage, WordpressPreview } from "./transform";

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string | Uint8Array; redirect: "manual"; signal?: AbortSignal }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export type WpConfig = { siteUrl: string; username: string; password: string; postStatus: "draft" | "publish"; defaultCategoryId: number | null };
export type WpImageBytes = { bytes: Uint8Array; contentType: string; filename: string };
export type WpDeps = {
  fetch: FetchLike;
  /** 허브 사진(storage 경로) → 바이트. 없으면 null. */
  loadImage: (path: string) => Promise<WpImageBytes | null>;
  /** 요청 하나의 시간 제한(ms). 기본 60초. */
  timeoutMs?: number;
  /** 주소 이름 → IP 목록(DNS). 있으면 사설·루프백·링크로컬로 풀리는 주소를 거절. 없으면 확인 안 함(시험). */
  resolveHost?: (host: string) => Promise<string[]>;
  now?: () => number;
};

// ---------------------------------------------------------------- 사설 주소 막기
function v4Private(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p as [number, number, number, number];
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
}
/** 사설·루프백·링크로컬·CGNAT·멀티캐스트·지정 안 됨이면 true. 모르는 모양도 true(닫힘). */
export function isPrivateAddress(ip: string): boolean {
  const s = ip.trim().toLowerCase();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) return v4Private(s);
  if (!s.includes(":")) return true;
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return v4Private(mapped[1]!);
  if (s === "::" || s === "::1") return true;
  const head = parseInt(s.split(":")[0] || "0", 16);
  if (Number.isNaN(head)) return true;
  return (head & 0xfe00) === 0xfc00 || (head & 0xffc0) === 0xfe80 || (head & 0xff00) === 0xff00;
}
async function hostCheck(deps: WpDeps, site: string): Promise<"ok" | "private" | "unresolved"> {
  if (!deps.resolveHost) return "ok";
  let ips: string[];
  try {
    ips = await deps.resolveHost(new URL(site).hostname);
  } catch {
    return "unresolved";
  }
  if (!ips.length) return "unresolved";
  return ips.some(isPrivateAddress) ? "private" : "ok";
}

export type WpResult =
  | { status: "published"; externalId: string; externalUrl: string | null; reused: boolean }
  | { status: "failed"; errorCode: string; errorMessage: string; finalSent: boolean }
  | { status: "unknown"; errorCode: string; errorMessage: string };

// ---------------------------------------------------------------- 주소·인증
const HOST_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
/** https 도메인 주소만. IP 숫자 주소·localhost·포트·사용자 정보·쿼리 거절. 끝 / 없앰. */
export function normalizeSiteUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.search || u.hash) return null;
  const host = u.hostname.toLowerCase();
  const labels = host.split(".");
  if (labels.length < 2 || !labels.every((l) => HOST_LABEL.test(l)) || /^[0-9]+$/.test(labels[labels.length - 1]!)) return null;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return null;
  const path = u.pathname.replace(/\/+$/, "");
  if (!/^(\/[A-Za-z0-9._~-]+)*$/.test(path)) return null;
  return `https://${host}${path}`;
}

function authHeader(username: string, password: string): string {
  return "Basic " + Buffer.from(`${username}:${password}`, "utf8").toString("base64");
}

/** 허브 줄 번호로 만든 고정 슬러그(같은 줄이면 언제 보내도 같음). */
export function hubSlug(targetId: string): string {
  return `wo-${targetId.replace(/-/g, "").slice(0, 12).toLowerCase()}`;
}

// ---------------------------------------------------------------- 요청 한 번
type Resp = { status: number; json: unknown; network: boolean; timedOut: boolean };

async function request(deps: WpDeps, cfg: Pick<WpConfig, "siteUrl" | "username" | "password">, method: string, path: string, body?: { json?: unknown; bytes?: Uint8Array; headers?: Record<string, string> }): Promise<Resp> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), deps.timeoutMs ?? 60_000);
  const headers: Record<string, string> = { Authorization: authHeader(cfg.username, cfg.password), Accept: "application/json", ...(body?.headers ?? {}) };
  let payload: string | Uint8Array | undefined;
  if (body?.json !== undefined) {
    headers["Content-Type"] = "application/json; charset=utf-8";
    payload = JSON.stringify(body.json);
  } else if (body?.bytes) {
    payload = body.bytes;
  }
  try {
    const res = await deps.fetch(`${cfg.siteUrl}/wp-json${path}`, { method, headers, body: payload, redirect: "manual", signal: ctrl.signal });
    let json: unknown = null;
    try {
      const t = await res.text();
      json = t ? JSON.parse(t) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, network: false, timedOut: false };
  } catch {
    return { status: 0, json: null, network: true, timedOut: ctrl.signal.aborted };
  } finally {
    clearTimeout(timer);
  }
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const wpCode = (r: Resp): string => {
  const c = obj(r.json)?.code;
  return typeof c === "string" ? c : "";
};

// ---------------------------------------------------------------- 연결 시험
export type WpConnection =
  | { ok: true; name: string; canPublish: boolean }
  | { ok: false; reason: "invalid_settings" | "private_address" | "unreachable" | "redirected" | "rest_off" | "auth_header_blocked" | "bad_credentials" | "forbidden" | "unexpected"; message: string };

const CONN_MSG: Record<Exclude<WpConnection, { ok: true }>["reason"], string> = {
  invalid_settings: "워드프레스 주소·사용자 이름·응용 프로그램 비밀번호를 먼저 저장해 주세요(주소는 https).",
  private_address: "이 주소는 내부(사설) 주소로 연결돼 보낼 수 없습니다. 공개된 워드프레스 주소를 적어 주세요.",
  unreachable: "워드프레스 주소에 닿지 않습니다. 주소가 맞는지, 도메인 연결이 끝났는지 확인해 주세요.",
  redirected: "주소가 다른 곳으로 넘어갑니다. 넘어간 뒤의 주소(https, www 여부 포함)를 그대로 적어 주세요.",
  rest_off: "워드프레스 REST API가 꺼져 있거나 주소가 다릅니다. 보안 플러그인이 REST를 막는지 확인해 주세요.",
  auth_header_blocked: "워드프레스가 로그인 정보를 받지 못했습니다. 호스팅(예: 카페24)이 Authorization 머리글을 막는 경우입니다. 안내문의 .htaccess 한 줄을 넣어 주세요.",
  bad_credentials: "사용자 이름 또는 응용 프로그램 비밀번호가 틀렸습니다.",
  forbidden: "이 계정은 글을 쓸 권한이 없습니다(글쓴이 이상 필요).",
  unexpected: "워드프레스가 예상하지 못한 답을 했습니다. 잠시 뒤 다시 해 주세요.",
};
const connFail = (reason: Exclude<WpConnection, { ok: true }>["reason"]): WpConnection => ({ ok: false, reason, message: CONN_MSG[reason] });

/** GET /wp/v2/users/me?context=edit 로 인증·권한 확인. 글은 만들지 않는다. */
export async function testConnection(deps: WpDeps, cfg: Partial<WpConfig>): Promise<WpConnection> {
  const site = normalizeSiteUrl(cfg.siteUrl);
  if (!site || !cfg.username || !cfg.password) return connFail("invalid_settings");
  const host = await hostCheck(deps, site);
  if (host === "private") return connFail("private_address");
  if (host === "unresolved") return connFail("unreachable");
  const r = await request(deps, { siteUrl: site, username: cfg.username, password: cfg.password }, "GET", "/wp/v2/users/me?context=edit");
  if (r.network) return connFail("unreachable");
  if (r.status >= 300 && r.status < 400) return connFail("redirected");
  if (r.status === 404) return connFail("rest_off");
  if (r.status === 401) {
    const c = wpCode(r);
    // 인증 정보가 PHP까지 오지 않으면 워드프레스는 "로그인 안 함"으로 본다
    if (c === "rest_not_logged_in") return connFail("auth_header_blocked");
    if (c === "incorrect_password" || c === "invalid_username" || c === "invalid_email" || c === "rest_authentication_failed" || c === "application_passwords_disabled") return connFail("bad_credentials");
    return connFail("bad_credentials");
  }
  if (r.status === 403) return connFail("forbidden");
  if (r.status !== 200) return connFail("unexpected");
  const me = obj(r.json);
  if (!me) return connFail("rest_off");
  const caps = obj(me.capabilities) ?? {};
  const roles = Array.isArray(me.roles) ? me.roles.filter((x): x is string => typeof x === "string") : [];
  const canPublish = caps.publish_posts === true || roles.some((x) => x === "administrator" || x === "editor" || x === "author");
  if (!canPublish && caps.edit_posts !== true) return connFail("forbidden");
  return { ok: true, name: typeof me.name === "string" ? me.name : "", canPublish };
}

// ---------------------------------------------------------------- 게시
function fail(errorCode: string, errorMessage: string, finalSent = false): WpResult {
  return { status: "failed", errorCode, errorMessage, finalSent };
}

const decodeEntities = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");

async function findBySlug(deps: WpDeps, cfg: WpConfig, slug: string): Promise<{ id: string; link: string | null } | null | "error"> {
  const r = await request(deps, cfg, "GET", `/wp/v2/posts?slug=${encodeURIComponent(slug)}&status=publish,future,draft,pending,private&context=edit&_fields=id,link,slug`);
  if (r.network || r.status !== 200 || !Array.isArray(r.json)) return "error";
  const hit = (r.json as unknown[]).map(obj).find((p) => p && p.slug === slug && (typeof p.id === "number" || typeof p.id === "string"));
  if (!hit) return null;
  return { id: String(hit.id), link: typeof hit.link === "string" && hit.link.startsWith("https://") ? hit.link : null };
}

async function tagIds(deps: WpDeps, cfg: WpConfig, names: readonly string[]): Promise<number[] | null> {
  const out: number[] = [];
  for (const name of names) {
    const s = await request(deps, cfg, "GET", `/wp/v2/tags?search=${encodeURIComponent(name)}&per_page=100&_fields=id,name`);
    if (s.network || s.status !== 200 || !Array.isArray(s.json)) return null;
    const hit = (s.json as unknown[]).map(obj).find((t) => t && typeof t.name === "string" && decodeEntities(t.name).toLowerCase() === name.toLowerCase() && typeof t.id === "number");
    if (hit) {
      out.push(hit.id as number);
      continue;
    }
    const c = await request(deps, cfg, "POST", "/wp/v2/tags", { json: { name } });
    const made = obj(c.json);
    if (c.status === 201 && made && typeof made.id === "number") {
      out.push(made.id);
      continue;
    }
    const exists = wpCode(c) === "term_exists" ? obj(obj(c.json)?.data)?.term_id : undefined;
    if (typeof exists === "number") {
      out.push(exists);
      continue;
    }
    return null;
  }
  return out;
}

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp" };

/**
 * 사진 하나. 이름은 `<글 슬러그>-<순번>`으로 정해, 올리기 전에 같은 이름(미디어 슬러그)을 먼저 찾아 있으면 다시 쓴다
 * (다시 실행 때 사진이 또 올라가지 않게).
 */
async function uploadImage(deps: WpDeps, cfg: WpConfig, img: HubImage, mediaSlug: string): Promise<{ id: number; url: string } | null> {
  const look = await request(deps, cfg, "GET", `/wp/v2/media?slug=${encodeURIComponent(mediaSlug)}&context=edit&_fields=id,source_url,slug`);
  if (look.network || look.status !== 200 || !Array.isArray(look.json)) return null;
  const prev = (look.json as unknown[]).map(obj).find((m) => m && m.slug === mediaSlug && typeof m.id === "number" && typeof m.source_url === "string" && m.source_url.startsWith("https://"));
  if (prev) return { id: prev.id as number, url: prev.source_url as string };
  const file = await deps.loadImage(img.path);
  if (!file || !EXT[file.contentType] || file.bytes.length === 0 || file.bytes.length > 20 * 1024 * 1024) return null;
  const name = `${mediaSlug}.${EXT[file.contentType]}`;
  const r = await request(deps, cfg, "POST", "/wp/v2/media", {
    bytes: file.bytes,
    headers: { "Content-Type": file.contentType, "Content-Disposition": `attachment; filename="${name}"` },
  });
  const m = obj(r.json);
  if (r.status !== 201 || !m || typeof m.id !== "number" || typeof m.source_url !== "string" || !m.source_url.startsWith("https://")) return null;
  if (img.alt) await request(deps, cfg, "POST", `/wp/v2/media/${m.id}`, { json: { alt_text: img.alt } });
  return { id: m.id, url: m.source_url };
}

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * 워드프레스에 글 하나. 순서: 주소 확인(사설 거절) → 슬러그로 먼저 찾기(있으면 그 글) → 사진(같은 이름 있으면 다시 씀) → 태그 → 남은 시간·주소 다시 확인 → markFinal() → 글 만들기(마지막 요청).
 * markFinal이 false면 보내지 않고 실패(LEASE_LOST).
 */
export async function publishToWordpress(
  deps: WpDeps,
  input: { cfg: WpConfig; targetId: string; preview: WordpressPreview; markFinal: () => Promise<boolean>; deadlineAt?: number },
): Promise<WpResult> {
  const site = normalizeSiteUrl(input.cfg.siteUrl);
  if (!site || !input.cfg.username || !input.cfg.password) return fail("WP_NOT_CONFIGURED", CONN_MSG.invalid_settings);
  const cfg: WpConfig = { ...input.cfg, siteUrl: site };
  const slug = hubSlug(input.targetId);
  const hostOk = async (): Promise<WpResult | null> => {
    const h = await hostCheck(deps, site);
    if (h === "private") return fail("WP_PRIVATE_ADDRESS", CONN_MSG.private_address);
    if (h === "unresolved") return fail("WP_UNREACHABLE", CONN_MSG.unreachable);
    return null;
  };
  const early = await hostOk();
  if (early) return early;

  const found = await findBySlug(deps, cfg, slug);
  if (found === "error") return fail("WP_LOOKUP_FAILED", "워드프레스에서 기존 글을 확인하지 못해 보내지 않았습니다. 연결 시험을 해 주세요.");
  if (found) {
    // 보내는 것은 없지만 DB 규칙(올라감은 표시 뒤에만)에 맞춰 이 회차를 표시하고 그 글로 끝낸다.
    if (!(await input.markFinal())) return fail("LEASE_LOST", "임대가 끝나 결과를 적지 않았습니다.");
    return { status: "published", externalId: found.id, externalUrl: found.link, reused: true };
  }

  const p = input.preview;
  const uploaded: ({ id: number; url: string } | null)[] = [];
  for (const [i, img] of p.images.entries()) {
    const u = await uploadImage(deps, cfg, img, `${slug}-${i + 1}`);
    if (!u) return fail("WP_MEDIA_FAILED", "사진을 워드프레스에 올리지 못해 글은 보내지 않았습니다.");
    uploaded.push(u);
  }
  const tags = await tagIds(deps, cfg, p.tags);
  if (!tags) return fail("WP_TAGS_FAILED", "태그를 워드프레스에 만들지 못해 글은 보내지 않았습니다.");

  const featured = p.featured_index !== null ? uploaded[p.featured_index] ?? null : null;
  const extra = uploaded
    .map((u, i) => ({ u, i }))
    .filter(({ u, i }) => u && i !== p.featured_index)
    .map(({ u, i }) => `<figure><img src="${escAttr(u!.url)}" alt="${escAttr(p.images[i]?.alt ?? "")}"></figure>`)
    .join("");
  const body: Record<string, unknown> = {
    title: p.title,
    content: p.content_html + extra,
    excerpt: p.excerpt,
    status: cfg.postStatus,
    slug,
    tags,
  };
  if (featured) body.featured_media = featured.id;
  if (cfg.defaultCategoryId) body.categories = [cfg.defaultCategoryId];

  // 마지막 요청(시간 제한 + 여유 10초)이 실행 한도 안에 끝날 때만 보낸다
  const now = (deps.now ?? Date.now)();
  if (input.deadlineAt !== undefined && input.deadlineAt - now < (deps.timeoutMs ?? 60_000) + 10_000) {
    return fail("NO_TIME", "남은 실행 시간이 부족해 글은 보내지 않았습니다(사진은 올려 둠, 다시 발행하면 그 사진을 씀).");
  }
  const late = await hostOk(); // 보내기 직전에 한 번 더(주소가 그 사이 내부로 바뀐 경우)
  if (late) return late;
  if (!(await input.markFinal())) return fail("LEASE_LOST", "임대가 끝나 글을 보내지 않았습니다.");
  const r = await request(deps, cfg, "POST", "/wp/v2/posts", { json: body });
  if (r.network) {
    return r.timedOut
      ? { status: "unknown", errorCode: "WP_TIMEOUT", errorMessage: "워드프레스가 시간 안에 답하지 않았습니다. 워드프레스 글 목록에서 올라갔는지 확인해 주세요." }
      : { status: "unknown", errorCode: "WP_NETWORK", errorMessage: "글을 보낸 뒤 연결이 끊겼습니다. 워드프레스 글 목록에서 올라갔는지 확인해 주세요." };
  }
  const post = obj(r.json);
  if (r.status >= 200 && r.status < 300 && post && (typeof post.id === "number" || typeof post.id === "string")) {
    const link = typeof post.link === "string" && post.link.startsWith("https://") ? post.link : null;
    return { status: "published", externalId: String(post.id), externalUrl: link, reused: false };
  }
  if (r.status >= 400 && r.status < 500) {
    const why = r.status === 401 ? "인증이 거절됐습니다." : r.status === 403 ? "글 쓸 권한이 없습니다." : "워드프레스가 글을 받지 않았습니다.";
    return fail(`WP_REJECTED_${r.status}`, `${why} 고친 뒤 관리자 승인으로 다시 보낼 수 있습니다.`, true);
  }
  return { status: "unknown", errorCode: r.status >= 300 && r.status < 400 ? "WP_REDIRECTED" : `WP_HTTP_${r.status}`, errorMessage: "워드프레스 답을 알 수 없습니다. 워드프레스 글 목록에서 올라갔는지 확인해 주세요." };
}

/** "확인" 단추: 모름 상태 줄을 슬러그로 찾아본다. 찾으면 그 글(관리자가 주소 적기로 확정), 없으면 null, 확인 실패면 "error". */
export async function lookupHubPost(deps: WpDeps, input: { cfg: WpConfig; targetId: string }): Promise<{ id: string; link: string | null } | null | "error"> {
  const site = normalizeSiteUrl(input.cfg.siteUrl);
  if (!site || !input.cfg.username || !input.cfg.password) return "error";
  return findBySlug(deps, { ...input.cfg, siteUrl: site }, hubSlug(input.targetId));
}
