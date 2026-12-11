/**
 * 다섯 채널 공통 원문(20261210160000). 가짜 자료만.
 * 요청 키 멱등, 버전 기록·보호·보관, 키트 글 ↔ 원문(DB 원본 사진 대조, 한 트랜잭션), 사진 고르기, 초안 만들기·갱신(두 판 번호)·되돌리기,
 * 20개 방향, 목록 넘기기, 연결 조회, 버전 정리, 사진 사용 판정과 정리 경합(순차 끼워 넣기), 옛 경로 호환, 권한.
 * PGlite는 연결이 하나라 진짜 동시 실행은 재현하지 못한다. 경합은 정리의 각 단계 사이에 저장을 끼워 넣는 순서로 확인한다.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

const ADMIN = "00000000-0000-4000-8000-00000000c5a1";
const OTHER = "00000000-0000-4000-8000-00000000c5a2"; // 관리자 아님
const ADMIN2 = "00000000-0000-4000-8000-00000000c5a3";
// 시험 응답(jsonb)은 깊이 들어가 읽으므로 느슨한 형식을 쓴다
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = Record<string, any>;
const P = (n: number) => `hub/${n.toString(16).padStart(32, "0")}.jpg`;
const KEY = (n: number) => `00000000-0000-4000-9000-${n.toString(16).padStart(12, "0")}`;
const SB = "https://abcdefgh.supabase.co/storage/v1/object/public";
const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const SHA = "a".repeat(64);
/** 요청 키 k의 n번째(1부터) 사진이 복사될 허브 이름 */
const CP = (k: number, n: number) => `hub/${md5(`${KEY(k)}:${n}`)}.jpg`;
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
/** 읽기(항상 되돌림) */
const one = async (sql: string, params: unknown[] = []) => ((await run(db, null, null, sql, params)).rows[0] ?? {}) as J;
/** 남는 쓰기(소유자) */
const keep = async (sql: string, params: unknown[] = []) => ((await db.query(sql, params)).rows[0] ?? {}) as J;
const putObj = (name: string, days = 30, size = 1000) =>
  exec(db, `insert into storage.objects (bucket_id, name, metadata, created_at) values ('publish-hub', $1, jsonb_build_object('size', $3::text), now() - make_interval(days => $2))`, [name, days, size]);
const img = (n: number) => ({ path: P(n), alt: "" });
const saveSource = (key: number | null, origin: string, title: string, images: unknown[] = [], ref: string | null = null) =>
  svc("publish_hub_save_source", [ADMIN, null, null, key === null ? null : KEY(key), origin, ref, title, "<p>본문</p>", "", ["여행"], JSON.stringify(images), images.length ? 0 : null, null]);
const editItem = (id: string, version: number, title: string, images: unknown[] = []) =>
  svc("publish_hub_save_item", [ADMIN, id, version, title, "<p>고친 본문</p>", "", [], JSON.stringify(images), images.length ? 0 : null, null]);
const candidates = async () =>
  (await svcRows("select name from public.publish_hub_image_cleanup_candidates(86400, 1000)")).map((r) => r.name as string);
/** 서버가 키 k로 urls를 복사했다고 치고 넘길 목록(put=true면 보관함에도 넣음) */
async function copied(k: number, urls: string[], put = true) {
  const out = urls.map((u, i) => ({ source_url: u, path: CP(k, i + 1), sha256: SHA, size: 1000 }));
  if (put) for (const o of out) if (!(await one("select 1 x from storage.objects where name = $1", [o.path])).x) await putObj(o.path, 0);
  return out;
}
const capture = (ch: string, id: string, k: number, src: unknown[], actor = ADMIN) =>
  svc("publish_hub_capture_kit_post", [actor, ch, id, KEY(k), JSON.stringify(src)]);
const counts = () =>
  one("select (select count(*) from public.publish_hub_items)::int i, (select count(*) from public.publish_hub_item_versions)::int v, (select count(*) from public.publish_hub_kit_links)::int l, (select count(*) from public.publish_hub_targets)::int t");
const threadsPost = async (content: string, imageUrl: string | null = null, user = ADMIN, video: string | null = null) =>
  (await keep("insert into public.threads_posts (user_id, content, image_url, video_filename) values ($1, $2, $3, $4) returning id::text id", [user, content, imageUrl, video])).id as string;

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${ADMIN}', now()), ('${OTHER}', now()), ('${ADMIN2}', now());
     update public.profiles set approval_status = 'approved' where id in ('${ADMIN}', '${OTHER}', '${ADMIN2}');
     insert into public.role_assignments (user_id, role) values ('${ADMIN}', 'admin'), ('${ADMIN2}', 'admin');`,
  );
  await exec(db, STANDIN);
  for (let n = 1; n <= 60; n++) await putObj(P(n));
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("원문 저장: 요청 키 멱등·출처", () => {
  it("같은 키 두 번은 같은 원문(replayed), 다른 출처·다른 관리자가 같은 키면 REQUEST_KEY_REUSED, 키 없으면 거절", async () => {
    const a = await saveSource(1, "tistory", "티스토리에서 처음");
    expect(a).toMatchObject({ ok: true, replayed: false });
    expect(a.item.origin_channel).toBe("tistory");
    const b = await saveSource(1, "tistory", "티스토리에서 처음");
    expect(b).toMatchObject({ ok: true, replayed: true });
    expect(b.item.id).toBe(a.item.id);
    expect((await one("select count(*)::int n from public.publish_hub_items where request_key = $1", [KEY(1)])).n).toBe(1);
    expect((await saveSource(1, "wordpress", "다른 출처")).code).toBe("REQUEST_KEY_REUSED");
    const other = await svc("publish_hub_save_source", [ADMIN2, null, null, KEY(1), "tistory", null, "x", "", "", [], "[]", null, null]);
    expect(other.code).toBe("REQUEST_KEY_REUSED");
    expect((await saveSource(null, "hub", "키 없음")).code).toBe("INVALID_INPUT");
    expect((await saveSource(2, "hub", "출처 틀림", [], "abc")).code).toBe("INVALID_INPUT");
    expect((await saveSource(3, "space", "모르는 채널")).code).toBe("INVALID_INPUT");
  });
  it("고치기는 기존 판 번호 규칙 그대로(요청 키·키트 번호 넣으면 거절), 검사도 기존 그대로", async () => {
    const id = (await saveSource(4, "hub", "고칠 원문")).item.id as string;
    expect((await svc("publish_hub_save_source", [ADMIN, id, 1, KEY(5), "hub", null, "x", "", "", [], "[]", null, null])).code).toBe("INVALID_INPUT");
    const ok = await svc("publish_hub_save_source", [ADMIN, id, 1, null, "hub", null, "고친 제목", "", "", [], "[]", null, null]);
    expect(ok.item.version).toBe(2);
    expect((await svc("publish_hub_save_source", [ADMIN, id, 1, null, "hub", null, "옛 판", "", "", [], "[]", null, null])).code).toBe("CONFLICT");
    expect((await saveSource(6, "hub", "")).code).toBe("INVALID_INPUT");
  });
  it("올리지 않은 사진이면 기존 save_item 규칙대로 거절(INVALID_INPUT·정리 문구)이고 원문이 생기지 않는다", async () => {
    const r = await saveSource(7, "hub", "없는 사진", [{ path: P(999), alt: "" }]);
    expect(r.code).toBe("INVALID_INPUT");
    expect(r.message).toMatch(/정리/);
    expect((await one("select count(*)::int n from public.publish_hub_items where request_key = $1", [KEY(7)])).n).toBe(0);
  });
});

describe("원문 버전·보관", () => {
  const err = async (sql: string, params: unknown[] = []) => {
    await db.exec("begin");
    try {
      await db.query(sql, params);
      return null;
    } catch (e) {
      return (e as { message: string }).message;
    } finally {
      await db.exec("rollback");
    }
  };
  it("만들 때 v1, 옛 save_item으로 고쳐도 v2 행, 내용만 바꾸고 버전 안 올리면 거절, 버전 행은 고치기·지우기·비우기 불가", async () => {
    const id = (await saveSource(10, "hub", "버전 원문")).item.id as string;
    await editItem(id, 1, "버전 원문 2");
    const s1 = await svc("publish_hub_get_source", [ADMIN, id, 1]);
    const s2 = await svc("publish_hub_get_source", [ADMIN, id, null]);
    expect(s1.content).toMatchObject({ version: 1, title: "버전 원문" });
    expect(s2.content).toMatchObject({ version: 2, title: "버전 원문 2" });
    expect(s2.versions.map((v: J) => v.version)).toEqual([2, 1]);
    expect(await err("update public.publish_hub_items set title = '몰래' where id = $1", [id])).toMatch(/must bump version/);
    expect(await err("update public.publish_hub_item_versions set title = '몰래' where item_id = $1", [id])).toMatch(/immutable/);
    expect(await err("delete from public.publish_hub_item_versions where item_id = $1", [id])).toMatch(/prune function/);
    expect(await err("truncate public.publish_hub_item_versions cascade")).toMatch(/cannot be truncated/);
    expect((await svc("publish_hub_get_source", [ADMIN, id, 9])).code).toBe("NOT_FOUND");
  });
  it("보관: 판 번호가 올라도 그 판 내용 행이 생기고(지문 같음) 초안은 낡음 아님, 보관 원문은 읽기만 되고 초안·갱신·키트 글은 ARCHIVED", async () => {
    const id = (await saveSource(11, "hub", "보관할 원문")).item.id as string;
    const t = (await svc("publish_hub_create_target_from_source", [ADMIN, id, 1, "wordpress", JSON.stringify({ title: "보관 전" })])).target;
    const ar = await svc("publish_hub_archive_item", [ADMIN, id, 1]);
    expect(ar.ok).toBe(true);
    const h = await one("select array_agg(content_hash order by version) h, array_agg(version order by version) v from public.publish_hub_item_versions where item_id = $1", [id]);
    expect(h.v).toEqual([1, 2]);
    expect(h.h[0]).toBe(h.h[1]);
    const tj = (await one("select public.publish_hub_target_json(t) j from public.publish_hub_targets t where id = $1", [t.id])).j;
    expect(tj).toMatchObject({ source_version: 1, latest_version: 2, stale: false });
    const g = await svc("publish_hub_get_source", [ADMIN, id, null]);
    expect(g.ok).toBe(true);
    expect(g.item.archived_at).not.toBeNull();
    expect((await svc("publish_hub_refresh_target", [ADMIN, t.id, t.version, 2, "{}", true])).code).toBe("ARCHIVED");
    expect((await svc("publish_hub_create_target_from_source", [ADMIN, id, 2, "tistory", "{}"])).code).toBe("ARCHIVED");
    expect((await svc("publish_hub_create_kit_post", [ADMIN, id, 2, "threads", KEY(12), [], []])).code).toBe("ARCHIVED");
    expect((await svc("publish_hub_restore_target_revision", [ADMIN, t.id, 1, t.version])).code).toBe("ARCHIVED");
    const list = await svc("publish_hub_list_sources", [ADMIN, 100, "보관할 원문", null, null]);
    expect(list.sources).toEqual([]);
  });
});

describe("키트 글 → 원문(capture): DB 원본 사진 대조", () => {
  it("쓰레드 글: 제목=첫 줄, 본문=문단 HTML(이스케이프), 사진 1장 복사본, 같은 키·같은 사진이면 같은 원문", async () => {
    const url = `${SB}/post-images/u/1.jpg`;
    const tid = await threadsPost("첫 줄 제목\n둘째 줄 <b>굵게</b>", url);
    const im = await svc("publish_hub_get_kit_post_images", [ADMIN, "threads", tid]);
    expect(im).toEqual({ ok: true, image_urls: [url] });
    const src = await copied(20, [url]);
    const r = await capture("threads", tid, 20, src);
    expect(r.ok).toBe(true);
    expect(r.item).toMatchObject({ title: "첫 줄 제목", origin_channel: "threads", origin_ref: tid, body_html: "<p>첫 줄 제목</p><p>둘째 줄 &lt;b&gt;굵게&lt;/b&gt;</p>" });
    expect(r.item.images).toEqual([{ path: CP(20, 1), alt: "" }]);
    const again = await capture("threads", tid, 20, src);
    expect(again).toMatchObject({ ok: true, replayed: true });
    expect(again.item.id).toBe(r.item.id);
    // 같은 키인데 사진 정보가 다르면 거절(쓰기 0)
    expect((await capture("threads", tid, 20, [{ ...src[0], size: 999 }])).code).toBe("REQUEST_KEY_REUSED");
    // 다른 키로 같은 글 → 연결은 하나
    expect((await capture("threads", tid, 21, await copied(21, [url]))).code).toBe("LINK_EXISTS");
    expect(await svc("publish_hub_get_kit_link", [ADMIN, "threads", tid])).toMatchObject({
      ok: true, linked: true, item_id: r.item.id, source_version: 1, latest_version: 1, stale: false, origin: true, archived: false,
    });
    // 없는 글은 NOT_FOUND(편집 띠 소유권 보완 뒤). 내 글인데 연결이 없으면 linked=false.
    expect(await svc("publish_hub_get_kit_link", [ADMIN, "threads", KEY(99)])).toEqual({ ok: false, code: "NOT_FOUND", message: "키트 글을 찾을 수 없습니다." });
    expect(await svc("publish_hub_get_kit_link", [ADMIN, "threads", await threadsPost("연결 없는 내 글")])).toEqual({ ok: true, linked: false });
  });
  it("편집 띠 소유권: 관리자 두 명, 세 채널, 내 글만 원문 정보, 남의 글·없는 글은 NOT_FOUND로 정보 0, 비관리자는 거절", async () => {
    const mk = {
      threads: (user: string) => threadsPost("띠 소유권 글", null, user),
      instagram: async (user: string) => (await keep("insert into public.insta_posts (user_id, caption) values ($1, '띠 소유권 글') returning id::text id", [user])).id as string,
      naver_blog: async (user: string) => (await keep("insert into public.blog_posts (user_id, title, content) values ($1, '띠 소유권 글', '<p>본문</p>') returning id::text id", [user])).id as string,
    };
    const missing = { threads: KEY(98), instagram: KEY(97), naver_blog: "999999999" };
    const nf = { ok: false, code: "NOT_FOUND", message: "키트 글을 찾을 수 없습니다." };
    let k = 200; // 다른 시험과 겹치지 않는 요청 키 번호
    for (const ch of ["threads", "instagram", "naver_blog"] as const) {
      const mine = await mk[ch](ADMIN);
      const theirs = await mk[ch](ADMIN2);
      const a = await capture(ch, mine, k++, [], ADMIN);
      const b = await capture(ch, theirs, k++, [], ADMIN2);
      expect(a.ok && b.ok).toBe(true);
      // 각자 자기 글: 원문 정보
      expect(await svc("publish_hub_get_kit_link", [ADMIN, ch, mine])).toMatchObject({ ok: true, linked: true, item_id: a.item.id, title: "띠 소유권 글", origin: true });
      expect(await svc("publish_hub_get_kit_link", [ADMIN2, ch, theirs])).toMatchObject({ ok: true, linked: true, item_id: b.item.id, origin: true });
      // 서로 남의 글: 연결이 있어도 NOT_FOUND, 원문 번호·제목·판 정보 없음
      expect(await svc("publish_hub_get_kit_link", [ADMIN, ch, theirs])).toEqual(nf);
      expect(await svc("publish_hub_get_kit_link", [ADMIN2, ch, mine])).toEqual(nf);
      // 없는 글
      expect(await svc("publish_hub_get_kit_link", [ADMIN, ch, missing[ch]])).toEqual(nf);
      // 내 글, 연결 없음
      expect(await svc("publish_hub_get_kit_link", [ADMIN2, ch, await mk[ch](ADMIN2)])).toEqual({ ok: true, linked: false });
      // 승인 관리자가 아니면 DB가 거절
      await expect(svc("publish_hub_get_kit_link", [OTHER, ch, mine])).rejects.toThrow();
    }
  });
  it("선택기 키트 초안 링크: 본인 글만 글 번호, 남의 연결·본인 연결 없음·지워진 글·주인 바뀐 글은 번호 없음, 중복은 최신이 뒤", async () => {
    const src = await saveSource(300, "hub", "초안 링크 소유권 원문");
    expect(src.ok).toBe(true);
    const id = src.item.id as string;
    const listFor = async (actor: string) => {
      const r = await svc("publish_hub_list_sources", [actor, 100, "초안 링크 소유권 원문", null, null]);
      expect(r.ok).toBe(true);
      return { raw: JSON.stringify(r), kits: (r.sources.find((s: J) => s.id === id)?.kit_posts ?? []) as J[] };
    };
    const made = {} as Record<"threads" | "instagram" | "naver_blog", { a: string; b: string }>;
    let k = 301;
    for (const ch of ["threads", "instagram", "naver_blog"] as const) {
      const a = await svc("publish_hub_create_kit_post", [ADMIN, id, 1, ch, KEY(k++), [], []]);
      const b = await svc("publish_hub_create_kit_post", [ADMIN2, id, 1, ch, KEY(k++), [], []]);
      expect(a.ok && b.ok).toBe(true);
      made[ch] = { a: a.kit_post_id, b: b.kit_post_id };
    }
    // 두 관리자 각자: 채널마다 본인 글 번호 하나(mine), 남의 연결은 채널·판만 있고 번호·mine 없음. 응답 어디에도 남의 글 번호가 없다.
    for (const [me, mineKey, theirsKey] of [[ADMIN, "a", "b"], [ADMIN2, "b", "a"]] as const) {
      const { raw, kits } = await listFor(me);
      for (const ch of ["threads", "instagram", "naver_blog"] as const) {
        const rows = kits.filter((x) => x.channel === ch);
        expect(rows).toHaveLength(2);
        expect(rows.filter((x) => x.mine === true).map((x) => x.kit_post_id)).toEqual([made[ch][mineKey]]);
        const other = rows.find((x) => x.mine !== true)!;
        expect(other).toEqual({ channel: ch, source_version: 1, stale: false });
        expect(raw).not.toContain(`"${made[ch][theirsKey]}"`);
      }
    }
    // 본인 링크 없음: ADMIN2만 연결한 원문은 ADMIN에게 번호 0(초안 있음 표시용 채널은 남음)
    const solo = await saveSource(310, "hub", "초안 링크 소유권 원문 둘");
    const s2 = await svc("publish_hub_create_kit_post", [ADMIN2, solo.item.id, 1, "threads", KEY(311), [], []]);
    expect(s2.ok).toBe(true);
    const l2 = await svc("publish_hub_list_sources", [ADMIN, 100, "초안 링크 소유권 원문 둘", null, null]);
    expect(l2.sources[0].kit_posts).toEqual([{ channel: "threads", source_version: 1, stale: false }]);
    expect(JSON.stringify(l2)).not.toContain(s2.kit_post_id);
    // 중복: ADMIN이 같은 채널 연결을 하나 더 → 둘 다 본인 번호, 최신이 뒤(선택기는 뒤의 것을 씀)
    const dup = await svc("publish_hub_create_kit_post", [ADMIN, id, 1, "threads", KEY(312), [], []]);
    expect(dup.ok).toBe(true);
    let mineThreads = (await listFor(ADMIN)).kits.filter((x) => x.channel === "threads" && x.mine === true).map((x) => x.kit_post_id);
    expect(mineThreads).toEqual([made.threads.a, dup.kit_post_id]);
    // 묵은 연결 1: 키트 글이 지워짐 → 그 연결은 번호 없음
    await keep("delete from public.threads_posts where id = $1::uuid", [dup.kit_post_id]);
    mineThreads = (await listFor(ADMIN)).kits.filter((x) => x.channel === "threads" && x.mine === true).map((x) => x.kit_post_id);
    expect(mineThreads).toEqual([made.threads.a]);
    // 묵은 연결 2: 키트 글 주인이 바뀜(연결 소유자 ADMIN, 글 주인 ADMIN2) → 두 사람 모두에게 번호 없음
    await keep("update public.insta_posts set user_id = $1 where id = $2::uuid", [ADMIN2, made.instagram.a]);
    for (const me of [ADMIN, ADMIN2]) {
      const { raw, kits } = await listFor(me);
      expect(raw).not.toContain(`"${made.instagram.a}"`);
      expect(kits.filter((x) => x.channel === "instagram")).toHaveLength(2);
    }
    // 판이 오르면 본인 연결도 낡음 표시는 그대로 받는다
    await editItem(id, 1, "초안 링크 소유권 원문 고침");
    const after = (await svc("publish_hub_list_sources", [ADMIN, 100, "초안 링크 소유권 원문 고침", null, null])).sources[0].kit_posts as J[];
    expect(after.find((x) => x.channel === "naver_blog" && x.mine === true)).toEqual({ channel: "naver_blog", kit_post_id: made.naver_blog.a, mine: true, source_version: 1, stale: true });
    // 승인 관리자가 아니면 DB가 거절(목록 자체)
    await expect(svc("publish_hub_list_sources", [OTHER, 10, null, null, null])).rejects.toThrow();
  });
  it("넘긴 사진이 DB 원본과 다르면 SOURCE_MISMATCH(주소·순서·개수), 정해진 이름이 아니면 INVALID_INPUT, 모두 쓰기 0", async () => {
    const url = `${SB}/post-images/u/2.jpg`;
    const tid = await threadsPost("사진 대조 글", url);
    const before = await counts();
    expect((await capture("threads", tid, 22, await copied(22, [`${SB}/post-images/u/다른.jpg`]))).code).toBe("SOURCE_MISMATCH");
    expect((await capture("threads", tid, 22, [])).code).toBe("SOURCE_MISMATCH");
    expect((await capture("threads", tid, 22, await copied(22, [url, url]))).code).toBe("SOURCE_MISMATCH");
    expect((await capture("threads", tid, 22, [{ source_url: url, path: P(3), sha256: SHA, size: 1000 }])).code).toBe("INVALID_INPUT");
    expect((await capture("threads", tid, 22, [{ source_url: url, path: CP(22, 1), sha256: "x", size: 1000 }])).code).toBe("INVALID_INPUT");
    expect((await capture("threads", tid, 22, [{ source_url: url, path: CP(22, 1), sha256: SHA, size: 1000, extra: 1 }])).code).toBe("SOURCE_MISMATCH");
    expect(await counts()).toEqual(before);
  });
  it("사진 복사 일부만 되고 DB 저장이 실패하면 쓰기 0, 같은 요청으로 나머지를 복사해 다시 하면 복구된다", async () => {
    const u1 = `${SB}/insta-post-images/c/0.jpg`;
    const u2 = `${SB}/insta-post-images/c/1.jpg`;
    const u3 = `${SB}/insta-post-images/c/2.jpg`;
    const ig = (await keep("insert into public.insta_posts (user_id, caption, hashtags, post_type, cover_image_url) values ($1, E'카드뉴스\\n둘째', array['자전거'], 'card_news', $2) returning id::text id", [ADMIN, u1])).id as string;
    // 슬라이드는 순서 칸대로(넣는 순서와 반대로 넣어 봄)
    await keep("insert into public.insta_post_slides (post_id, user_id, slide_order, image_url) values ($1, $2, 2, $3), ($1, $2, 1, $4)", [ig, ADMIN, u3, u2]);
    expect((await svc("publish_hub_get_kit_post_images", [ADMIN, "instagram", ig])).image_urls).toEqual([u1, u2, u3]);
    const before = await counts();
    const src = await copied(23, [u1, u2, u3], false);
    await putObj(src[0]!.path, 0); // 첫 장만 복사됨
    await putObj(src[1]!.path, 0, 500); // 둘째 장은 덜 쓰임(크기 다름)
    const r1 = await capture("instagram", ig, 23, src);
    expect(r1).toMatchObject({ ok: false, code: "IMAGE_IMPORT_FAILED" });
    expect(await counts()).toEqual(before);
    // 서버가 같은 이름으로 다시 복사(크기 맞음) + 셋째 장 → 같은 요청 키로 성공
    await exec(db, "update storage.objects set metadata = jsonb_build_object('size', '1000') where name = $1", [src[1]!.path]);
    await putObj(src[2]!.path, 0);
    const r2 = await capture("instagram", ig, 23, src);
    expect(r2.ok).toBe(true);
    expect(r2.item.images.map((x: J) => x.path)).toEqual([CP(23, 1), CP(23, 2), CP(23, 3)]);
    expect(r2.item.tags).toEqual(["자전거"]);
    expect(r2.item.cover_index).toBe(0);
  });
  it("더 이상 재시도하지 않는 복사본은 어디에도 안 쓰이므로 하루가 지나면 정리 후보, 하루 안이면 아님", async () => {
    const abandoned = CP(24, 1);
    const fresh = CP(25, 1);
    await putObj(abandoned, 2);
    await putObj(fresh, 0);
    const c = await candidates();
    expect(c).toContain(abandoned);
    expect(c).not.toContain(fresh);
    expect(c).not.toContain(CP(23, 1)); // 쓰이는 복사본은 후보 아님
  });
  it("동영상 글은 IMAGE_SOURCE_UNSUPPORTED, 남의 글·없는 글·형식 밖 번호는 NOT_FOUND, 비관리자는 거절", async () => {
    const vid = await threadsPost("동영상 글", null, ADMIN, "v.mp4");
    expect((await capture("threads", vid, 26, [])).code).toBe("IMAGE_SOURCE_UNSUPPORTED");
    expect((await svc("publish_hub_get_kit_post_images", [ADMIN, "threads", vid])).code).toBe("IMAGE_SOURCE_UNSUPPORTED");
    const theirs = await threadsPost("남의 글", null, ADMIN2);
    expect((await capture("threads", theirs, 27, [])).code).toBe("NOT_FOUND");
    expect((await capture("threads", "not-a-uuid", 28, [])).code).toBe("NOT_FOUND");
    expect((await capture("naver_blog", "abc", 29, [])).code).toBe("NOT_FOUND");
    await expect(capture("threads", theirs, 30, [], OTHER)).rejects.toThrow();
  });
  it("네이버블로그: 본문 img 순서대로 원문 사진, 본문에서는 img를 뺌, 제목·요약 그대로", async () => {
    const b1 = `${SB}/blog-post-images/b/1.png`;
    const b2 = `${SB}/blog-post-images/b/2.png`;
    const bl = (await keep(`insert into public.blog_posts (user_id, title, excerpt, content) values ($1, '블로그 제목', '요약', $2) returning id::text id`,
      [ADMIN, `<p>앞</p><img alt="a" src="${b1}"><p>가운데</p><p><img src="${b2}"></p>`])).id as string;
    const r = await capture("naver_blog", bl, 31, await copied(31, [b1, b2]));
    expect(r.item).toMatchObject({ title: "블로그 제목", summary: "요약", body_html: "<p>앞</p><p>가운데</p><p></p>", origin_ref: bl });
    expect(r.item.images.map((x: J) => x.path)).toEqual([CP(31, 1), CP(31, 2)]);
  });
});

describe("원문 → 키트 글(create_kit_post): 사진은 명시 선택", () => {
  let id = "";
  beforeAll(async () => {
    id = (await saveSource(40, "wordpress", "WP에서 처음", [img(2), { path: P(3), alt: '둘째 "사진"' }])).item.id;
  });
  it("원문 사진이 있으면 고르기 필수, 쓰레드는 한 장만(두 장 고르면 IMAGE_LIMIT), 원문 사진 두 장은 그대로", async () => {
    const n0 = (await one("select count(*)::int n from public.threads_posts")).n;
    expect((await svc("publish_hub_create_kit_post", [ADMIN, id, 1, "threads", KEY(41), null, []])).code).toBe("IMAGE_CHOICE_REQUIRED");
    expect((await svc("publish_hub_create_kit_post", [ADMIN, id, 1, "threads", KEY(41), [0, 1], [`${SB}/post-images/a.jpg`, `${SB}/post-images/b.jpg`]])).code).toBe("IMAGE_LIMIT");
    expect((await svc("publish_hub_create_kit_post", [ADMIN, id, 1, "threads", KEY(41), [2], [`${SB}/post-images/a.jpg`]])).code).toBe("INVALID_INPUT");
    expect((await svc("publish_hub_create_kit_post", [ADMIN, id, 1, "threads", KEY(41), [1], []])).code).toBe("IMAGE_COUNT_MISMATCH");
    expect((await svc("publish_hub_create_kit_post", [ADMIN, id, 1, "threads", KEY(41), [1], [`${SB}/publish-hub/hub/x.jpg`]])).code).toBe("IMAGE_SOURCE_UNSUPPORTED");
    expect((await one("select count(*)::int n from public.threads_posts")).n).toBe(n0);
    const url = `${SB}/post-images/hub-copy/b.jpg`;
    const r = await svc("publish_hub_create_kit_post", [ADMIN, id, 1, "threads", KEY(41), [1], [url]]);
    expect(r).toMatchObject({ ok: true, replayed: false, channel: "threads", source_version: 1 });
    expect(await one("select content, image_url, status, user_id::text u from public.threads_posts where id = $1::uuid", [r.kit_post_id]))
      .toEqual({ content: "WP에서 처음\n\n본문", image_url: url, status: "draft", u: ADMIN });
    expect(await svc("publish_hub_create_kit_post", [ADMIN, id, 1, "threads", KEY(41), [1], [url]])).toMatchObject({ ok: true, replayed: true, kit_post_id: r.kit_post_id });
    expect((await svc("publish_hub_create_kit_post", [ADMIN, id, 1, "threads", KEY(41), [0], [url]])).code).toBe("REQUEST_KEY_REUSED");
    expect((await one("select image_choice from public.publish_hub_kit_links where request_key = $1", [KEY(41)])).image_choice).toEqual([1]);
    expect((await svc("publish_hub_get_source", [ADMIN, id, 1])).content.images).toHaveLength(2);
    // 빈 배열 = 사진 없이(명시)
    const none = await svc("publish_hub_create_kit_post", [ADMIN, id, 1, "threads", KEY(42), [], []]);
    expect((await one("select image_url from public.threads_posts where id = $1::uuid", [none.kit_post_id])).image_url).toBeNull();
  });
  it("네이버블로그는 고른 순서대로 본문 끝에, alt는 원문 alt(이스케이프)", async () => {
    const urls = [`${SB}/blog-post-images/x/1.jpg`, `${SB}/blog-post-images/x/0.jpg`];
    const r = await svc("publish_hub_create_kit_post", [ADMIN, id, 1, "naver_blog", KEY(43), [1, 0], urls]);
    const content = (await one("select content from public.blog_posts where id = $1::bigint", [r.kit_post_id])).content as string;
    expect(content).toBe(`<p>본문</p><p><img src="${urls[0]}" alt="둘째 &quot;사진&quot;"></p><p><img src="${urls[1]}" alt=""></p>`);
    expect((await svc("publish_hub_create_kit_post", [ADMIN, id, 9, "naver_blog", KEY(44), [], []])).code).toBe("NOT_FOUND");
  });
});

describe("채널 초안: 만들기·갱신(두 판 번호)·되돌리기", () => {
  let id = "";
  let target: J = {};
  it("원문 버전이 다르면 VERSION_CONFLICT, 맞으면 줄 생성(출발 지문), 이미 있으면 그 줄 그대로", async () => {
    id = (await saveSource(50, "tistory", "티스토리 원문", [img(5)])).item.id;
    const pv = { title: "티스토리 원문", content_html: "<p>본문</p>", tags: [] };
    expect((await svc("publish_hub_create_target_from_source", [ADMIN, id, 2, "tistory", JSON.stringify(pv)])).code).toBe("VERSION_CONFLICT");
    const r = await svc("publish_hub_create_target_from_source", [ADMIN, id, 1, "tistory", JSON.stringify(pv)]);
    expect(r.target).toMatchObject({ platform: "tistory", source_version: 1, latest_version: 1, stale: false, edited: false });
    target = r.target;
    const again = await svc("publish_hub_create_target_from_source", [ADMIN, id, 1, "tistory", JSON.stringify({ title: "다름" })]);
    expect(again).toMatchObject({ ok: true, replayed: true });
    expect(again.target.preview.title).toBe("티스토리 원문");
  });
  it("초안을 고쳐도 원문·다른 초안은 그대로, edited=true", async () => {
    const wp = await svc("publish_hub_create_target_from_source", [ADMIN, id, 1, "wordpress", JSON.stringify({ title: "WP 초안" })]);
    const ed = await svc("publish_hub_save_target", [ADMIN, id, "tistory", JSON.stringify({ title: "손으로 고침", content_html: "<p>본문</p>", tags: [] }), target.version]);
    expect(ed.target.edited).toBe(true);
    target = ed.target;
    expect((await svc("publish_hub_get_source", [ADMIN, id, null])).content.title).toBe("티스토리 원문");
    expect((await one("select preview ->> 'title' t from public.publish_hub_targets where id = $1", [wp.target.id])).t).toBe("WP 초안");
  });
  it("확인 화면을 본 뒤 원문이나 초안 중 하나라도 바뀌면 확인해도 쓰기 0(VERSION_CONFLICT/CONFLICT), 두 판 다 맞을 때만 덮고 보관", async () => {
    await editItem(id, 1, "티스토리 원문 v2", [img(5)]);
    expect((await one("select public.publish_hub_target_json(t) j from public.publish_hub_targets t where id = $1", [target.id])).j)
      .toMatchObject({ stale: true, source_version: 1, latest_version: 2 });
    const pv2 = { title: "티스토리 원문 v2", content_html: "<p>고친 본문</p>", tags: [], extra_key: 1 };
    const need = await svc("publish_hub_refresh_target", [ADMIN, target.id, target.version, 2, JSON.stringify(pv2), false]);
    expect(need).toMatchObject({ ok: false, code: "NEEDS_CONFIRM", target_version: target.version, source_version: 2 });
    expect(need.changed_keys).toEqual(["content_html", "other", "title"]);
    // 확인 화면을 보는 사이 원문이 v3이 됨 → 확인(true)해도 v2 기준 요청은 거절, 초안 그대로
    await editItem(id, 2, "티스토리 원문 v3", [img(5)]);
    expect((await svc("publish_hub_refresh_target", [ADMIN, target.id, need.target_version, need.source_version, JSON.stringify(pv2), true])).code).toBe("VERSION_CONFLICT");
    // 다시 확인 화면(v3) → 그 사이 초안이 고쳐짐 → 확인해도 거절
    const need2 = await svc("publish_hub_refresh_target", [ADMIN, target.id, target.version, 3, JSON.stringify(pv2), false]);
    expect(need2.code).toBe("NEEDS_CONFIRM");
    const ed = await svc("publish_hub_save_target", [ADMIN, id, "tistory", JSON.stringify({ title: "또 고침", content_html: "<p>본문</p>", tags: [] }), target.version]);
    expect((await svc("publish_hub_refresh_target", [ADMIN, target.id, need2.target_version, need2.source_version, JSON.stringify(pv2), true])).code).toBe("CONFLICT");
    expect((await one("select preview ->> 'title' t from public.publish_hub_targets where id = $1", [target.id])).t).toBe("또 고침");
    expect((await one("select count(*)::int n from public.publish_hub_target_revisions where target_id = $1", [target.id])).n).toBe(0);
    target = ed.target;
    expect((await svc("publish_hub_refresh_target", [ADMIN, target.id, target.version, 3, JSON.stringify(pv2), null])).code).toBe("INVALID_INPUT");
    const ok = await svc("publish_hub_refresh_target", [ADMIN, target.id, target.version, 3, JSON.stringify(pv2), true]);
    expect(ok).toMatchObject({ ok: true, saved_revision: 1 });
    expect(ok.target).toMatchObject({ source_version: 3, stale: false, edited: false, version: target.version + 1 });
    target = ok.target;
    const revs = await svc("publish_hub_list_target_revisions", [ADMIN, target.id]);
    expect(revs.revisions).toHaveLength(1);
    expect(revs.revisions[0]).toMatchObject({ revision: 1, source_version: 1 });
    expect(revs.revisions[0].preview.title).toBe("또 고침");
  });
  it("손대지 않은 초안은 확인 없이 갱신, 잠긴 상태(needs_human)는 TARGET_LOCKED", async () => {
    await editItem(id, 3, "티스토리 원문 v4", [img(5)]);
    const r = await svc("publish_hub_refresh_target", [ADMIN, target.id, target.version, 4, JSON.stringify({ title: "v4", content_html: "", tags: [] }), false]);
    expect(r.ok).toBe(true);
    target = r.target;
    await exec(db, "update public.publish_hub_targets set status = 'needs_human' where id = $1", [target.id]);
    expect((await svc("publish_hub_refresh_target", [ADMIN, target.id, target.version, 4, "{}", true])).code).toBe("TARGET_LOCKED");
    expect((await svc("publish_hub_restore_target_revision", [ADMIN, target.id, 1, target.version])).code).toBe("TARGET_LOCKED");
    await exec(db, "update public.publish_hub_targets set status = 'draft' where id = $1", [target.id]);
  });
  it("되돌리기: 지금 것도 보관, 되돌린 초안은 edited=true라 다음 갱신은 확인 필요, 옛 판 번호면 거절, 보관은 최근 10개", async () => {
    expect((await svc("publish_hub_restore_target_revision", [ADMIN, target.id, 1, target.version - 1])).code).toBe("CONFLICT");
    const r = await svc("publish_hub_restore_target_revision", [ADMIN, target.id, 1, target.version]);
    expect(r.ok).toBe(true);
    expect(r.target).toMatchObject({ edited: true, source_version: 1 });
    expect(r.target.preview.title).toBe("또 고침");
    target = r.target;
    expect((await svc("publish_hub_refresh_target", [ADMIN, target.id, target.version, 4, JSON.stringify({ title: "v4" }), false])).code).toBe("NEEDS_CONFIRM");
    for (let k = 0; k < 12; k++) {
      target = (await svc("publish_hub_refresh_target", [ADMIN, target.id, target.version, 4, JSON.stringify({ title: `반복 ${k}` }), true])).target;
    }
    const revs = (await svc("publish_hub_list_target_revisions", [ADMIN, target.id])).revisions as J[];
    expect(revs).toHaveLength(10);
    expect(revs[0]!.revision - revs[9]!.revision).toBe(9);
  });
});

describe("20개 방향: 출발 채널 원문 → 나머지 네 채널", () => {
  it("다섯 출발(허브 처음 작성 2·키트 글 3) × 네 도착 = 20, 모두 초안 생성·원문 불변, 키트 도착은 키트 글도 생성", async () => {
    const CH = ["wordpress", "tistory", "naver_blog", "instagram", "threads"] as const;
    const KIT = new Set(["naver_blog", "instagram", "threads"]);
    const BUCKET: Record<string, string> = { threads: "post-images", instagram: "insta-post-images", naver_blog: "blog-post-images" };
    const done: string[] = [];
    let k = 1000;
    for (const from of CH) {
      let id: string;
      if (from === "wordpress" || from === "tistory") {
        id = (await saveSource(k++, from, `${from} 출발`, [img(40)])).item.id;
      } else {
        const url = `${SB}/${BUCKET[from]}/m/${from}.jpg`;
        let post: string;
        if (from === "threads") post = await threadsPost(`${from} 출발`, url);
        else if (from === "instagram") post = (await keep("insert into public.insta_posts (user_id, caption, image_url) values ($1, $2, $3) returning id::text id", [ADMIN, `${from} 출발`, url])).id;
        else post = (await keep("insert into public.blog_posts (user_id, title, content) values ($1, $2, $3) returning id::text id", [ADMIN, `${from} 출발`, `<p>본문</p><img src="${url}">`])).id;
        const key = k++;
        const r = await capture(from, post, key, await copied(key, [url]));
        expect(r.ok, from).toBe(true);
        id = r.item.id;
      }
      const hash0 = (await one("select content_hash h from public.publish_hub_item_versions where item_id = $1 and version = 1", [id])).h;
      for (const to of CH.filter((c) => c !== from)) {
        const t = await svc("publish_hub_create_target_from_source", [ADMIN, id, 1, to, JSON.stringify({ title: `${from}→${to}` })]);
        expect(t.ok, `${from}→${to}`).toBe(true);
        expect(t.target, `${from}→${to}`).toMatchObject({ platform: to, source_version: 1, stale: false });
        if (KIT.has(to)) {
          const kp = await svc("publish_hub_create_kit_post", [ADMIN, id, 1, to, KEY(k++), [0], [`${SB}/${BUCKET[to]}/c/${from}.jpg`]]);
          expect(kp.ok, `${from}→${to} 키트 글`).toBe(true);
        }
        done.push(`${from}→${to}`);
      }
      const after = await one("select i.version, v.content_hash h from public.publish_hub_items i join public.publish_hub_item_versions v on v.item_id = i.id and v.version = i.version where i.id = $1", [id]);
      expect(after, from).toEqual({ version: 1, h: hash0 });
    }
    expect(new Set(done).size).toBe(20);
  });
});

describe("목록·넘기기·옛 경로", () => {
  it("커서로 끝까지 넘기면 빠짐·겹침 없음, 커서 하나만이면 거절, 검색", async () => {
    const all: string[] = [];
    let cur: J | null = null;
    for (let page = 0; page < 100; page++) {
      const r: J = await svc("publish_hub_list_sources", [ADMIN, 3, null, cur?.updated_at ?? null, cur?.id ?? null]);
      all.push(...r.sources.map((s: J) => s.id));
      cur = r.next_cursor;
      if (!cur) break;
    }
    const n = (await one("select count(*)::int n from public.publish_hub_items where archived_at is null")).n;
    expect(all).toHaveLength(n);
    expect(new Set(all).size).toBe(n);
    expect((await svc("publish_hub_list_sources", [ADMIN, 3, null, new Date().toISOString(), null])).code).toBe("INVALID_INPUT");
    const q = await svc("publish_hub_list_sources", [ADMIN, 100, "티스토리 원문", null, null]);
    expect(q.sources.map((s: J) => s.title)).toEqual(["티스토리 원문 v4"]);
    expect(q.sources[0].targets.find((t: J) => t.platform === "wordpress")).toMatchObject({ source_version: 1, stale: true });
  });
  it("옛 save_item(허브 화면)으로 만든 원문도 v1 버전, 옛 save_target 줄도 출발 버전·지문이 채워진다", async () => {
    const r = await svc("publish_hub_save_item", [ADMIN, null, null, "옛 경로 원문", "", "", [], "[]", null, null]);
    const id = r.item.id as string;
    expect(r.item.origin_channel).toBe("hub");
    expect((await svc("publish_hub_get_source", [ADMIN, id, 1])).content.title).toBe("옛 경로 원문");
    const t = await svc("publish_hub_save_target", [ADMIN, id, "wordpress", JSON.stringify({ title: "옛" }), null]);
    expect(t.target).toMatchObject({ source_version: 1, edited: false });
  });
});

describe("버전 정리·사진 판정·정리 경합(순차 끼워 넣기)", () => {
  it("최신 20개와 초안·키트 연결·보관이 쓰는 버전은 남기고 나머지만, 한 번 개수 제한, 배타 잠금", async () => {
    const id = (await saveSource(60, "hub", "많이 고친 원문")).item.id as string;
    await svc("publish_hub_create_target_from_source", [ADMIN, id, 1, "wordpress", JSON.stringify({ title: "v1 초안" })]);
    for (let v = 1; v < 26; v++) await editItem(id, v, `판 ${v + 1}`);
    expect((await one("select count(*)::int n from public.publish_hub_item_versions where item_id = $1", [id])).n).toBe(26);
    expect((await svcRows("select public.publish_hub_prune_versions(2) n"))[0]!.n).toBe(2);
    await svcRows("select public.publish_hub_prune_versions(500) n");
    const left = (await one("select array_agg(version order by version) v from public.publish_hub_item_versions where item_id = $1", [id])).v as number[];
    expect(left[0]).toBe(1); // 초안이 쓰는 v1
    expect(left.slice(1)).toEqual(Array.from({ length: 20 }, (_, i) => i + 7));
    await expect(svcRows("select public.publish_hub_prune_versions(501)")).rejects.toThrow();
    await db.exec("begin");
    try {
      await db.query("select public.publish_hub_prune_versions(1)");
      const l = await db.query("select mode from pg_locks where locktype = 'advisory' and objid = 1 and classid = 4242");
      expect((l.rows as J[]).map((x) => x.mode)).toEqual(["ExclusiveLock"]);
    } finally {
      await db.exec("rollback");
    }
  });
  it("보관 미리보기에만 남은 사진은 후보 아님, 옛 원문 버전에만 남은 사진은 후보", async () => {
    const id = (await saveSource(61, "hub", "사진 판정", [img(30)])).item.id as string;
    const t = await svc("publish_hub_create_target_from_source", [ADMIN, id, 1, "instagram", JSON.stringify({ caption: "c", images: [img(31)] })]);
    await editItem(id, 1, "사진 판정 2", []);
    const r = await svc("publish_hub_refresh_target", [ADMIN, t.target.id, t.target.version, 2, JSON.stringify({ caption: "c2", images: [] }), false]);
    expect(r.ok).toBe(true);
    const c = await candidates();
    expect(c).toContain(P(30));
    expect(c).not.toContain(P(31));
  });
  it("경합 1: 후보로 고른 뒤 다시 확인 전에 그 사진을 쓰는 원문이 저장되면 지우지 않는다", async () => {
    expect(await candidates()).toContain(P(50));
    await saveSource(62, "hub", "끼어든 저장", [img(50)]);
    expect(await svc("publish_hub_image_still_unused", [[P(50)]])).toEqual([]);
  });
  it("경합 2: 후보로 고른 뒤 갱신이 그 사진을 보관 미리보기로 옮겨도 지우지 않는다(초안→보관 이동은 한 트랜잭션)", async () => {
    const id = (await saveSource(63, "hub", "옮김", [])).item.id as string;
    const t = await svc("publish_hub_create_target_from_source", [ADMIN, id, 1, "instagram", JSON.stringify({ caption: "c", images: [img(51)] })]);
    expect(await candidates()).not.toContain(P(51));
    await svc("publish_hub_refresh_target", [ADMIN, t.target.id, t.target.version, 1, JSON.stringify({ caption: "c2", images: [] }), false]);
    expect(await svc("publish_hub_image_still_unused", [[P(51)]])).toEqual([]);
    // 보관이 10개를 넘어 밀려나면 그때부터 후보
    let cur = (await one("select public.publish_hub_target_json(t) j from public.publish_hub_targets t where id = $1", [t.target.id])).j as J;
    for (let k = 0; k < 10; k++) cur = (await svc("publish_hub_refresh_target", [ADMIN, cur.id, cur.version, 1, JSON.stringify({ caption: `r${k}`, images: [] }), true])).target;
    expect(await svc("publish_hub_image_still_unused", [[P(51)]])).toEqual([P(51)]);
  });
  it("경합 3: 버전 정리 중에도 초안이 쓰는 판은 남아 갱신·되돌리기가 계속된다", async () => {
    const id = (await saveSource(64, "hub", "정리 중 갱신")).item.id as string;
    const t = await svc("publish_hub_create_target_from_source", [ADMIN, id, 1, "wordpress", JSON.stringify({ title: "v1" })]);
    for (let v = 1; v < 23; v++) await editItem(id, v, `정리 ${v + 1}`);
    await svcRows("select public.publish_hub_prune_versions(500)");
    expect((await one("select count(*)::int n from public.publish_hub_item_versions where item_id = $1 and version = 1", [id])).n).toBe(1);
    const r = await svc("publish_hub_refresh_target", [ADMIN, t.target.id, t.target.version, 23, JSON.stringify({ title: "v23" }), false]);
    expect(r.ok).toBe(true);
    await svcRows("select public.publish_hub_prune_versions(500)");
    expect((await one("select count(*)::int n from public.publish_hub_item_versions where item_id = $1 and version = 1", [id])).n).toBe(1);
    expect((await svc("publish_hub_restore_target_revision", [ADMIN, t.target.id, 1, r.target.version])).ok).toBe(true);
  });
});

describe("권한", () => {
  it("새 함수는 service_role만 실행, 내부 함수는 아무도, 새 표 셋은 누구도 직접 못 읽음, 비관리자 actor는 거절", async () => {
    const priv = async (role: string, f: string) => (await one(`select has_function_privilege('${role}', 'public.${f}', 'execute') x`)).x;
    for (const f of [
      "publish_hub_save_source(uuid, uuid, integer, uuid, text, text, text, text, text, text[], jsonb, integer, text)",
      "publish_hub_capture_kit_post(uuid, text, text, uuid, jsonb)",
      "publish_hub_get_kit_post_images(uuid, text, text)",
      "publish_hub_create_kit_post(uuid, uuid, integer, text, uuid, integer[], text[], text)",
      "publish_hub_create_target_from_source(uuid, uuid, integer, text, jsonb)",
      "publish_hub_refresh_target(uuid, uuid, integer, integer, jsonb, boolean)",
      "publish_hub_list_sources(uuid, integer, text, timestamptz, uuid)",
      "publish_hub_get_source(uuid, uuid, integer)",
      "publish_hub_get_kit_link(uuid, text, text)",
      "publish_hub_list_target_revisions(uuid, uuid)",
      "publish_hub_restore_target_revision(uuid, uuid, integer, integer)",
      "publish_hub_prune_versions(integer)",
    ]) {
      expect(await priv("service_role", f), f).toBe(true);
      expect(await priv("anon", f), f).toBe(false);
      expect(await priv("authenticated", f), f).toBe(false);
    }
    for (const f of [
      "publish_hub_history_guard()", "publish_hub_preview_hash(jsonb)", "publish_hub_html_to_text(text)", "publish_hub_kit_image_urls(uuid, text, text)",
      "publish_hub_content_hash(text, text, text, text[], jsonb, integer, text)", "publish_hub_is_stale(uuid, integer)",
    ]) {
      for (const r of ["service_role", "anon", "authenticated"]) expect(await priv(r, f), `${r} ${f}`).toBe(false);
    }
    for (const t of ["publish_hub_item_versions", "publish_hub_target_revisions", "publish_hub_kit_links"]) {
      for (const r of ["anon", "authenticated", "service_role"]) {
        expect((await one(`select has_table_privilege('${r}', 'public.${t}', 'select') x`)).x, `${r} ${t}`).toBe(false);
      }
    }
    await expect(svc("publish_hub_list_sources", [OTHER, 10, null, null, null])).rejects.toThrow();
    await expect(svc("publish_hub_list_sources", [ADMIN, 10, null, null, null], "authenticated")).rejects.toThrow();
  });
  it("옛 publish_hub_save_item은 10인자 하나만(겹침 정의 없음)", async () => {
    expect((await one("select count(*)::int n from pg_proc where proname = 'publish_hub_save_item'")).n).toBe(1);
  });
});

describe("워드프레스 키트 원고와 공통 원문", () => {
  it("작성자만 원고를 원문으로 저장할 수 있고 같은 요청을 다시 보내도 연결은 하나다", async () => {
    const post = await keep(`insert into public.wba_posts (user_id, platform, title, html, status)
      values ($1, 'wordpress', '워드프레스 보관 원고', '<p>원고 내용</p>', 'ready') returning id::text id`, [ADMIN]);
    expect(await capture("wordpress", post.id, 510, [], ADMIN2)).toMatchObject({ ok: false, code: "NOT_FOUND" });
    const saved = await capture("wordpress", post.id, 510, []);
    expect(saved).toMatchObject({ ok: true, item: { origin_channel: "wordpress", origin_ref: post.id } });
    expect(await capture("wordpress", post.id, 510, [])).toMatchObject({ ok: true, replayed: true, item: { id: saved.item.id } });
    expect(await svc("publish_hub_get_kit_link", [ADMIN, "wordpress", post.id])).toMatchObject({ ok: true, item_id: saved.item.id });
    expect(await svc("publish_hub_get_kit_link", [ADMIN2, "wordpress", post.id])).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("선택한 사진을 워드프레스 보관함에서 확인한 뒤 본인 키트 초안을 한 번만 만든다", async () => {
    const original = await saveSource(511, "hub", "워드프레스에서 이어 쓸 원문", [img(59), img(60)]);
    expect(original.ok).toBe(true);
    await exec(db, "insert into storage.buckets (id, name) values ('wba-images', 'wba-images') on conflict (id) do nothing");
    const copies = [1, 2].map(n => `hub-copy/${ADMIN}/${md5(`${KEY(512)}:${n}`)}.jpg`);
    const urls = copies.map(path => `${SB}/wba-images/${path}`);
    const create = () => svc("publish_hub_create_kit_post", [ADMIN, original.item.id, 1, "wordpress", KEY(512), [0, 1], urls, "<p>본문</p>"]);
    expect(await create()).toMatchObject({ ok: false, code: "IMAGE_IMPORT_FAILED" });
    for (const [i, path] of copies.entries()) {
      expect(await svc("publish_hub_register_kit_copy", [ADMIN, "wba-images", path, "kit_post", P(59 + i), SHA, 1000, KEY(512)])).toMatchObject({ ok: true });
      await exec(db, "insert into storage.objects (bucket_id, name) values ('wba-images', $1)", [path]);
    }
    const made = await create();
    expect(made).toMatchObject({ ok: true, replayed: false, channel: "wordpress" });
    expect(await create()).toMatchObject({ ok: true, replayed: true, kit_post_id: made.kit_post_id });
    const native = await one("select user_id, status, html, images, remote_id from public.wba_posts where id = $1", [made.kit_post_id]);
    expect(native).toMatchObject({ user_id: ADMIN, status: "draft", remote_id: null,
      images: [{ slot: "featured", path: copies[0] }, { slot: "section-1", path: copies[1] }] });
    expect(native.html).not.toContain(urls[0]);
    expect(native.html).toContain(urls[1]);
    expect(await svc("publish_hub_get_kit_post_images", [ADMIN, "wordpress", made.kit_post_id])).toMatchObject({ ok: true, image_urls: urls });
    const mine = await svc("publish_hub_list_sources", [ADMIN, 10, "워드프레스에서 이어 쓸 원문", null, null]);
    const theirs = await svc("publish_hub_list_sources", [ADMIN2, 10, "워드프레스에서 이어 쓸 원문", null, null]);
    expect(mine.sources[0].kit_posts[0]).toMatchObject({ kit_post_id: made.kit_post_id, mine: true });
    expect(theirs.sources[0].kit_posts[0]).not.toHaveProperty("kit_post_id");
  });
});
