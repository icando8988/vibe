/**
 * 블로그 초안 사진·티스토리 인계·사진 사본 등록(20261210170000). 가짜 자료만.
 * 사본 등록(복사 전, 같은 내용 재등록·다른 내용 거절·소유 경로·고치기·지우기·비우기 금지), 정리 후보(읽기만, 참조·나이·등록),
 * 티스토리 인계 묶음(임대 주인만, 같은 내용 유지·바뀌면 복사 기록 비움), 복사 기록(지문 대조), 인계 정보 읽기(티스토리·네이버),
 * target_json archived, 권한.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const ADMIN = "00000000-0000-4000-8000-00000000b1a1";
const OTHER = "00000000-0000-4000-8000-00000000b1a2"; // 관리자 아님
const W = "hub-worker:1";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = Record<string, any>;
const P = (n: number) => `hub/${n.toString(16).padStart(32, "0")}.jpg`;
const C = (owner: string, n: number) => `hub-copy/${owner}/${n.toString(16).padStart(32, "0")}.jpg`;
const SHA = "b".repeat(64);
const SB = "https://abcdefgh.supabase.co/storage/v1/object/public";
const STANDIN = `
create schema if not exists storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text,
  metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now());
insert into storage.buckets (id, name) values ('publish-hub', 'publish-hub');
`;

let db: Db;
async function svcRows(sql: string, params: unknown[] = [], role = "service_role"): Promise<J[]> {
  await db.exec("begin");
  try {
    await db.exec(`set local role ${role}`);
    const r = await db.query(sql, params);
    await db.exec("commit");
    return r.rows as J[];
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}
const svc = async (fn: string, params: unknown[], role = "service_role") =>
  (await svcRows(`select public.${fn}(${params.map((_, i) => `$${i + 1}`).join(", ")}) r`, params, role))[0]!.r as J;
const one = async (sql: string, params: unknown[] = []) => ((await run(db, null, null, sql, params)).rows[0] ?? {}) as J;
const keep = async (sql: string, params: unknown[] = []) => ((await db.query(sql, params)).rows[0] ?? {}) as J;
const reg = (path: string, o: Partial<{ owner: string; bucket: string; purpose: string; source: string; sha: string; size: number; key: string | null }> = {}) =>
  svc("publish_hub_register_kit_copy", [o.owner ?? ADMIN, o.bucket ?? "blog-post-images", path, o.purpose ?? "blog", o.source ?? P(1), o.sha ?? SHA, o.size ?? 1000, o.key ?? null]);
const candidates = async () => (await svcRows("select path from public.publish_hub_kit_copy_candidates(604800, 500)")).map((r) => r.path as string);
/** 등록 시각을 과거로(트리거가 고치기를 막으므로 소유자가 트리거를 잠시 끄고) */
async function age(path: string, days: number) {
  await db.exec("alter table public.publish_hub_kit_copies disable trigger publish_hub_kit_copies_guard");
  await db.query("update public.publish_hub_kit_copies set created_at = now() - make_interval(days => $2) where path = $1", [path, days]);
  await db.exec("alter table public.publish_hub_kit_copies enable trigger publish_hub_kit_copies_guard");
}
async function newItem(images: unknown[] = [{ path: P(1), alt: "출발" }]) {
  const r = await svc("publish_hub_save_item", [ADMIN, null, null, "원더풀 1일차", "<p>본문</p>", "", ["여행"], JSON.stringify(images), null, null]);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return r.item as J;
}
async function newTarget(itemId: string, platform: string, preview: unknown) {
  const r = await svc("publish_hub_save_target", [ADMIN, itemId, platform, JSON.stringify(preview), null]);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return r.target as J;
}
const blogPreview = (images: unknown[] = [{ path: P(1), alt: "출발" }]) => ({ title: "제목", content_html: "<p>본문</p>", tags: ["여행"], images });
/** 티스토리 줄을 임대 상태로 */
async function leasedTistory(images: unknown[] = [{ path: P(1), alt: "출발" }]) {
  const item = await newItem(images);
  const t = await newTarget(item.id, "tistory", blogPreview(images));
  expect((await svc("publish_hub_queue", [ADMIN, item.id, ["tistory"], null])).ok).toBe(true);
  const c = await svc("publish_hub_claim", [W, 120, t.id]);
  expect(c.target?.id).toBe(t.id);
  return { item, t: c.target as J };
}

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${ADMIN}', now()), ('${OTHER}', now());
     update public.profiles set approval_status = 'approved' where id in ('${ADMIN}', '${OTHER}');
     insert into public.role_assignments (user_id, role) values ('${ADMIN}', 'admin');`,
  );
}, 120_000);
afterAll(async () => {
  await db?.close();
});

it("티스토리 확장이 등록한 블로그에 한 번만 발행하고 허브에 주소를 기록한다", async () => {
  const { t } = await leasedTistory();
  expect(await svc("publish_hub_record_handoff", [t.id, W, "제목", "<p>본문</p>", ["여행"]])).toMatchObject({ ok: true });
  expect(await svc("publish_hub_record_result", [t.id, W, "needs_human", null, null, null, null, null])).toMatchObject({ ok: true });
  const handoff = await one("select package_hash from public.publish_hub_handoffs where target_id = $1", [t.id]);
  const hash = "e".repeat(64);
  const blogName = "owner-blog";
  const web = (action: string, data: J) => svc("tistory_extension_web", [ADMIN, action, JSON.stringify(data)]);
  const request = (action: string, target: string | null, data: J) => svc("tistory_extension_request", [hash, action, target, JSON.stringify(data)]);
  const enqueueData = { targetId: t.id, packageHash: handoff.package_hash };
  expect(await svc("tistory_extension_request", ["f".repeat(64), "whoami", null, "{}"])).toMatchObject({ ok: false, code: "DENIED" });
  expect(await web("connect", { blogName, tokenHash: hash })).toMatchObject({ ok: true });
  expect(await web("read", {})).toMatchObject({ ok: true, blogName, expired: false });
  expect(await request("whoami", null, {})).toMatchObject({ ok: true, blogName });
  expect(await web("enqueue", enqueueData)).toMatchObject({ ok: false, code: "DISABLED" });
  await svc("distribution_set_live_control", [ADMIN, "global", true, 1, "test"]);
  await svc("distribution_set_live_control", [ADMIN, "tistory", true, 1, "test"]);
  try {
    expect(await web("enqueue", enqueueData)).toMatchObject({ ok: true });
    expect(await web("enqueue", enqueueData)).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(await request("task", null, { blogName: "other-blog" })).toEqual({ ok: true, task: null });
    const claim = await request("task", null, { blogName });
    expect(claim).toMatchObject({ ok: true, task: { id: t.id, blogName, title: "제목", html: "<p>본문</p>" } });
    expect(await request("task", null, { blogName })).toEqual({ ok: true, task: null });
    const run = { runId: claim.task.runId };
    expect(await request("input-result", t.id, { ...run, status: "publish_ready" })).toMatchObject({ ok: true, publication: { state: "ready" } });
    expect(await request("arm", t.id, { ...run, blogName: "other-blog" })).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(await request("arm", t.id, { ...run, blogName })).toMatchObject({ ok: true, publication: { state: "publishing" } });
    expect(await request("arm", t.id, { ...run, blogName })).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(await request("published", t.id, { ...run, url: "https://other-blog.tistory.com/123" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    const url = "https://owner-blog.tistory.com/123";
    expect(await request("published", t.id, { ...run, url })).toMatchObject({ ok: true, publication: { state: "published", url } });
    expect(await request("published", t.id, { ...run, url })).toMatchObject({ ok: true, publication: { state: "published", url } });
    expect(await one("select status, external_url from public.publish_hub_targets where id = $1", [t.id])).toMatchObject({ status: "published", external_url: url });
  } finally {
    await svc("distribution_set_live_control", [ADMIN, "tistory", false, 2, "test complete"]);
    await svc("distribution_set_live_control", [ADMIN, "global", false, 2, "test complete"]);
  }
});

describe("사진 사본 등록", () => {
  it("복사 전 등록: 처음 ok, 같은 내용 재등록 ok, 다른 내용은 COPY_CONFLICT", async () => {
    const p = C(ADMIN, 1);
    expect(await reg(p)).toMatchObject({ ok: true });
    expect(await reg(p)).toMatchObject({ ok: true });
    expect(await reg(p, { sha: "c".repeat(64) })).toMatchObject({ ok: false, code: "COPY_CONFLICT" });
    expect(await reg(p, { size: 999 })).toMatchObject({ ok: false, code: "COPY_CONFLICT" });
    expect(await reg(p, { source: P(2) })).toMatchObject({ ok: false, code: "COPY_CONFLICT" });
    expect((await one("select count(*)::int n from public.publish_hub_kit_copies where path = $1", [p])).n).toBe(1);
  });

  it("소유 경로: 경로 둘째 칸이 주인 번호가 아니면 INVALID_INPUT, 관리자 아니면 거절", async () => {
    expect(await reg(C(OTHER, 2))).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await reg("hub-copy/abc.jpg")).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await reg(C(ADMIN, 3), { bucket: "publish-hub" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    // kit_post는 요청 키가 있어야, blog는 없어야
    expect(await reg(C(ADMIN, 4), { purpose: "kit_post" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await reg(C(ADMIN, 4), { key: "00000000-0000-4000-9000-000000000001" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    await expect(reg(C(OTHER, 5), { owner: OTHER })).rejects.toThrow();
  });

  it("고치기·지우기·비우기 금지", async () => {
    const p = C(ADMIN, 6);
    await reg(p);
    await expect(keep("update public.publish_hub_kit_copies set size = 1 where path = $1", [p])).rejects.toThrow(/immutable/);
    await expect(keep("delete from public.publish_hub_kit_copies where path = $1", [p])).rejects.toThrow(/immutable/);
    await expect(keep("truncate public.publish_hub_kit_copies")).rejects.toThrow(/truncated/);
  });
});

describe("사본 정리 후보(읽기만)", () => {
  it("7일 미만 나이·500 넘는 개수는 거절", async () => {
    await expect(svcRows("select * from public.publish_hub_kit_copy_candidates(86400, 10)")).rejects.toThrow(/7일/);
    await expect(svcRows("select * from public.publish_hub_kit_copy_candidates(604800, 501)")).rejects.toThrow(/7일/);
  });

  it("오래되고 아무 데서도 가리키지 않는 등록 사본만 후보. 키트 글·카드뉴스·인계 묶음·초안 원본이 가리키면 아님", async () => {
    const free = C(ADMIN, 0x10);
    const young = C(ADMIN, 0x11);
    const inBlog = C(ADMIN, 0x12);
    const inSlide = C(ADMIN, 0x13);
    const inThreads = C(ADMIN, 0x14);
    const inDraft = C(ADMIN, 0x15);
    for (const p of [free, young, inBlog, inSlide, inThreads]) await reg(p, { source: P(0x99) });
    await reg(inDraft, { source: P(0x15) });
    for (const p of [free, inBlog, inSlide, inThreads, inDraft]) await age(p, 30);
    await keep("insert into public.blog_posts (user_id, title, content) values ($1, '글', $2)", [ADMIN, `<p><img src="${SB}/blog-post-images/${inBlog}"></p>`]);
    const post = await keep("insert into public.insta_posts (user_id, caption) values ($1, '캡션') returning id", [ADMIN]);
    await keep("insert into public.insta_post_slides (post_id, user_id, slide_order, image_urls) values ($1, $2, 1, $3)", [post.id, ADMIN, [`${SB}/blog-post-images/${inSlide}`]]);
    await keep("insert into public.threads_posts (user_id, content, image_url) values ($1, '글', $2)", [ADMIN, `${SB}/blog-post-images/${inThreads}`]);
    const item = await newItem([{ path: P(0x15), alt: "" }]);
    await newTarget(item.id, "naver_blog", blogPreview([{ path: P(0x15), alt: "" }]));
    const got = await candidates();
    expect(got).toContain(free);
    for (const p of [young, inBlog, inSlide, inThreads, inDraft]) expect(got).not.toContain(p);
    // 등록 안 된 사본은 후보가 될 수 없다(등록표만 본다)
    expect(got.every((p) => p.startsWith("hub-copy/"))).toBe(true);
    // 읽기만: 행 수 그대로
    const before = (await one("select count(*)::int n from public.publish_hub_kit_copies")).n;
    await candidates();
    expect((await one("select count(*)::int n from public.publish_hub_kit_copies")).n).toBe(before);
  });
});

describe("티스토리 인계 묶음", () => {
  it("임대 주인만 남김. 같은 내용은 그대로(복사 기록 유지), 바뀌면 새 묶음·복사 기록 비움", async () => {
    const { t } = await leasedTistory();
    expect(await svc("publish_hub_record_handoff", [t.id, "hub-worker:2", "제목", "<p>본문</p>", ["여행"]])).toMatchObject({ ok: false, code: "LEASE_LOST" });
    const a = await svc("publish_hub_record_handoff", [t.id, W, "제목", "<p>본문</p>", ["여행"]]);
    expect(a).toMatchObject({ ok: true, changed: true });
    expect(a.package_hash).toMatch(/^[0-9a-f]{64}$/);
    // 관리자 복사 기록
    expect(await svc("publish_hub_mark_handoff_copied", [ADMIN, t.id, "0".repeat(64)])).toMatchObject({ ok: false, code: "CONFLICT" });
    const m = await svc("publish_hub_mark_handoff_copied", [ADMIN, t.id, a.package_hash]);
    expect(m).toMatchObject({ ok: true, copy_count: 1 });
    expect((await one("select count(*)::int n from public.audit_events where action = 'publish_hub.handoff_copied' and target_id = $1", [t.id])).n).toBe(1);
    // 같은 내용 다시 → 복사 기록 유지
    expect(await svc("publish_hub_record_handoff", [t.id, W, "제목", "<p>본문</p>", ["여행"]])).toMatchObject({ ok: true, changed: false });
    expect((await svc("publish_hub_get_handoff", [ADMIN, t.id])).package.copied_at).not.toBeNull();
    // 바뀐 내용 → 복사 기록 비움, 옛 지문으로 복사 표시 불가
    const b = await svc("publish_hub_record_handoff", [t.id, W, "제목", "<p>고친 본문</p>", ["여행"]]);
    expect(b).toMatchObject({ ok: true, changed: true });
    const g = await svc("publish_hub_get_handoff", [ADMIN, t.id]);
    expect(g).toMatchObject({ ok: true, platform: "tistory", status: "publishing" });
    expect(g.package).toMatchObject({ html: "<p>고친 본문</p>", copied_at: null, package_hash: b.package_hash });
    expect(await svc("publish_hub_mark_handoff_copied", [ADMIN, t.id, a.package_hash])).toMatchObject({ ok: false, code: "CONFLICT" });
  });

  it("티스토리 줄만, 빈 제목 거절, 묶음 없으면 복사 표시 NOT_FOUND", async () => {
    const item = await newItem();
    const th = await newTarget(item.id, "threads", { text: "글", image: null });
    expect((await svc("publish_hub_queue", [ADMIN, item.id, ["threads"], null])).ok).toBe(true);
    await svc("publish_hub_claim", [W, 120, th.id]);
    expect(await svc("publish_hub_record_handoff", [th.id, W, "제목", "<p>x</p>", []])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    const { t } = await leasedTistory();
    expect(await svc("publish_hub_record_handoff", [t.id, W, "  ", "<p>x</p>", []])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await svc("publish_hub_mark_handoff_copied", [ADMIN, t.id, "a".repeat(64)])).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await svc("publish_hub_get_handoff", [ADMIN, th.id])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });

  it("네이버 인계 정보: 키트 글의 인계 시각·입력 상태", async () => {
    const item = await newItem();
    const nv = await newTarget(item.id, "naver_blog", blogPreview());
    const post = await keep("insert into public.blog_posts (user_id, title, content, extension_handoff_at, naver_input_status) values ($1, '글', '<p>x</p>', now(), 'running') returning id::text id", [ADMIN]);
    await keep("update public.publish_hub_targets set kit_ref = $2 where id = $1", [nv.id, post.id]);
    const g = await svc("publish_hub_get_handoff", [ADMIN, nv.id]);
    expect(g).toMatchObject({ ok: true, platform: "naver_blog", kit_post_missing: false });
    expect(g.kit_post).toMatchObject({ kit_post_id: post.id, input_status: "running" });
    expect(g.kit_post.handed_off_at).not.toBeNull();
  });
});

describe("초안 JSON archived", () => {
  it("원문 보관 여부가 초안 JSON에 나온다", async () => {
    const item = await newItem();
    const t = await newTarget(item.id, "tistory", blogPreview());
    expect(t.archived).toBe(false);
    await keep("update public.publish_hub_items set archived_at = now() where id = $1", [item.id]);
    const j = await one("select public.publish_hub_target_json(t) j from public.publish_hub_targets t where t.id = $1", [t.id]);
    expect(j.j.archived).toBe(true);
  });
});

describe("권한", () => {
  it("새 함수는 service_role만", async () => {
    for (const role of ["anon", "authenticated"]) {
      await expect(svc("publish_hub_get_handoff", [ADMIN, "00000000-0000-4000-8000-000000000000"], role)).rejects.toThrow(/permission denied/);
      await expect(svcRows("select * from public.publish_hub_kit_copy_candidates(604800, 1)", [], role)).rejects.toThrow(/permission denied/);
      await expect(svcRows("select count(*) from public.publish_hub_kit_copies", [], role)).rejects.toThrow(/permission denied/);
      await expect(svcRows("select count(*) from public.publish_hub_handoffs", [], role)).rejects.toThrow(/permission denied/);
    }
    await expect(svcRows("select count(*) from public.publish_hub_handoffs")).rejects.toThrow(/permission denied/);
  });
});

void STANDIN;
