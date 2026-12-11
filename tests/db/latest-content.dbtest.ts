/**
 * 최신콘텐츠 공개 후보(Claude-back, 2026-12-11, Codex-master msg_54d6d076ff6e·msg_ca40fe7cb32e).
 * migration 20261211190000(키트 쓰레드 게시 시각)·20261211190100(latest_content_candidates)과 판정부(latest-content-core)를 합성 자료로.
 * 다섯 채널 공개 글만 · 초안/예약/실패/모름/주소 없음/시각 없음/관리자 아님/보관 제외 · 워드프레스 draft·허브 워드프레스·티스토리 인계만 제외 회귀 ·
 * 쓰레드 시각은 트리거만 · 실행 권한 · 공개 승인 주입 전 기본 비공개 · 되돌리기 문장 뒤 구조 같음.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { emptyDb, migrationFiles, run, type Db } from "./harness.mjs";
import { loadLatestContent, type ChannelRead } from "@/server/public-feed/latest-content-core";
import { LATEST_CONTENT_CHANNELS, type LatestContentChannel } from "@/lib/content/latest-content";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
type J = Record<string, unknown>;
const MIG_A = "20261211190000_threads_posts_published_at.sql";
const MIG_B = "20261211190100_latest_content_candidates.sql";
const MIG_C = "20261212100000_latest_content_visibility.sql";
const MIG_D = "20261212100100_home_content_cta_label.sql";
const rd = (p: string) => readFileSync(join(ROOT, p), "utf8");
const ADMIN = "00000000-0000-4000-8000-00000000c0a1";
const ADMIN2 = "00000000-0000-4000-8000-00000000c0a2"; // admin 역할이지만 승인 안 됨
const MEMBER = "00000000-0000-4000-8000-00000000c0b1"; // 일반 회원
const T0 = "2026-12-10T01:00:00+00:00";

async function db(skip: string[] = []): Promise<Db> {
  const d = await emptyDb();
  await d.exec(rd("tests/db/supabase-stub.sql"));
  await d.exec(rd("tests/db/storage-real-standin.sql"));
  for (const f of migrationFiles()) if (!skip.includes(basename(f))) await d.exec(readFileSync(f, "utf8"));
  await d.exec(rd("supabase/operations/publish-hub-images/APPLY.sql"));
  await d.exec(`insert into auth.users (id, email_confirmed_at) values ('${ADMIN}', now()), ('${ADMIN2}', now()), ('${MEMBER}', now());
    update public.profiles set approval_status = 'approved' where id in ('${ADMIN}', '${MEMBER}');
    insert into public.role_assignments (user_id, role) values ('${ADMIN}', 'admin'), ('${ADMIN2}', 'admin');`);
  return d;
}

async function svc(d: Db, fn: string, params: unknown[]): Promise<J> {
  await d.exec("begin");
  try {
    await d.exec("set local role service_role");
    const r = await d.query(`select public.${fn}(${params.map((_, i) => `$${i + 1}`).join(", ")}) r`, params);
    await d.exec("commit");
    return (r.rows[0] as J).r as J;
  } catch (e) {
    await d.exec("rollback");
    throw e;
  }
}
const cand = async (d: Db, ch: string, limit = 30) => (await svc(d, "latest_content_candidates", [ch, limit])) as unknown as J[];

/** 허브 원문 + 대상 하나. status 등은 소유자 권한으로 바로 적는다(합성 자료). */
async function hub(d: Db, o: { title: string; platform: string; status: string; url?: string | null; at?: string | null; owner?: string; archived?: boolean; preview: J }) {
  const it = await svc(d, "publish_hub_save_item", [ADMIN, null, null, o.title, `<p>${o.title} 본문</p>`, "", [], "[]", null, null]);
  expect(it.ok, JSON.stringify(it)).toBe(true);
  const itemId = (it.item as J).id as string;
  const t = await svc(d, "publish_hub_save_target", [ADMIN, itemId, o.platform, JSON.stringify(o.preview), null]);
  expect(t.ok, JSON.stringify(t)).toBe(true);
  const id = ((t.target ?? t.item) as J).id as string;
  await d.exec("set session_replication_role = replica"); // 합성 자료: 보호 트리거를 건너뛰고 상태만 적는다
  await d.query(
    `update public.publish_hub_targets set status = $2, external_url = $3, published_at = $4::timestamptz where id = $1`,
    [id, o.status, o.url ?? null, o.at ?? null],
  );
  if (o.owner) await d.query(`update public.publish_hub_items set created_by = $2 where id = $1`, [itemId, o.owner]);
  if (o.archived) await d.query(`update public.publish_hub_items set archived_at = now() where id = $1`, [itemId]);
  await d.exec("set session_replication_role = origin");
  return id;
}

async function seed(d: Db) {
  const TI = { title: "t", html: "<p>t</p>", tags: [] };
  // 네이버·티스토리(허브)
  await hub(d, { title: "네이버 공개", platform: "naver_blog", status: "published", url: "https://blog.naver.com/wonder/1", at: T0, preview: TI });
  await hub(d, { title: "네이버 사람 대기", platform: "naver_blog", status: "needs_human", preview: TI });
  await hub(d, { title: "네이버 보관", platform: "naver_blog", status: "published", url: "https://blog.naver.com/wonder/2", at: T0, archived: true, preview: TI });
  await hub(d, { title: "네이버 회원 글", platform: "naver_blog", status: "published", url: "https://blog.naver.com/wonder/3", at: T0, owner: MEMBER, preview: TI });
  await hub(d, { title: "네이버 미승인 관리자", platform: "naver_blog", status: "published", url: "https://blog.naver.com/wonder/4", at: T0, owner: ADMIN2, preview: TI });
  await hub(d, { title: "티스토리 공개", platform: "tistory", status: "published", url: "https://wonder.tistory.com/5", at: "2026-12-10T03:00:00+00:00", preview: TI });
  const handoffOnly = await hub(d, { title: "티스토리 인계만", platform: "tistory", status: "needs_human", preview: TI });
  // 주소·시각이 남아 있어도 published가 아니면 제외(다시 사람 확인·모름으로 바뀐 대상)
  await hub(d, { title: "티스토리 다시 확인", platform: "tistory", status: "needs_human", url: "https://wonder.tistory.com/6", at: T0, preview: TI });
  await hub(d, { title: "네이버 모름", platform: "naver_blog", status: "unknown", url: "https://blog.naver.com/wonder/7", at: T0, preview: TI });
  await d.exec("set session_replication_role = replica");
  await d.query(
    `insert into public.publish_hub_handoffs (target_id, title, html, tags, package_hash, target_version, copied_at, copied_by, copy_count)
     values ($1, 't', '<p>t</p>', '{}', repeat('a', 64), 1, now(), $2, 1)`,
    [handoffOnly, ADMIN],
  ); // 복사까지 끝난 인계 기록이 있어도 대상이 published가 아니면 공개 아님
  await d.exec("set session_replication_role = origin");
  // 허브 워드프레스: published여도 원격 상태 미기록 → 제외
  await hub(d, { title: "허브 워드프레스", platform: "wordpress", status: "published", url: "https://wp.example.com/a", at: T0, preview: TI });
  // 허브 쓰레드·인스타
  await hub(d, { title: "허브 쓰레드", platform: "threads", status: "published", url: "https://www.threads.net/@w/post/H1", at: T0, preview: { text: "허브 쓰레드", image: null } });

  // 키트 쓰레드: 트리거가 시각을 적는다
  await d.query(`insert into public.threads_posts (id, user_id, content, status, published_at) values
    ('10000000-0000-4000-8000-000000000001', '${ADMIN}', '키트 쓰레드 새 게시', 'draft', '2020-01-01'),
    ('10000000-0000-4000-8000-000000000002', '${ADMIN}', '키트 쓰레드 실패', 'failed', null)`);
  await d.exec(`update public.threads_posts set status = 'published', threads_post_id = 'P1', threads_permalink = 'https://www.threads.com/@w/post/P1'
    where id = '10000000-0000-4000-8000-000000000001'`);
  // 합성 자료(보호 트리거 건너뜀): 옛 게시 글(시각 없음)·회원 글(시각 있음)·회원 인스타·회원 워드프레스
  await d.exec("set session_replication_role = replica");
  await d.exec(`insert into public.threads_posts (id, user_id, content, status, threads_post_id, threads_permalink, published_at) values
    ('10000000-0000-4000-8000-000000000004', '${ADMIN}', '옛 게시', 'published', 'P0', 'https://www.threads.net/@w/post/P0', null),
    ('10000000-0000-4000-8000-000000000003', '${MEMBER}', '회원 쓰레드', 'published', 'P3', 'https://www.threads.net/@m/post/P3', '${T0}')`);
  await d.exec(`insert into public.insta_posts (user_id, caption, status, ig_permalink, published_at) values
    ('${MEMBER}', '회원 인스타', 'published', 'https://www.instagram.com/p/M1/', '${T0}')`);
  await d.exec(`insert into public.wba_posts (user_id, platform, title, html, status, remote_url, published_at, blog_ref) values
    ('${MEMBER}', 'wordpress', '회원 워드프레스', '<p>m</p>', 'published', 'https://m.example.com/a/', '${T0}', 'https://m.example.com')`);
  await d.exec("set session_replication_role = origin");

  // 키트 인스타·카드뉴스
  await d.exec(`insert into public.insta_posts (user_id, caption, status, ig_permalink, published_at) values
    ('${ADMIN}', '인스타 공개', 'published', 'https://www.instagram.com/p/A1/', '2026-12-09T00:00:00Z'),
    ('${ADMIN}', '인스타 실패', 'failed', null, null),
    ('${ADMIN}', '인스타 주소 없음', 'published', null, '2026-12-09T00:00:00Z')`);
  await d.exec(`insert into public.cns_insta_posts (user_id, title, caption, status, permalink, published_at) values
    ('${ADMIN}', '카드뉴스', '카드 설명', 'published', 'https://www.instagram.com/p/C1/', '2026-12-08T00:00:00Z'),
    ('${ADMIN}', '카드 예약', '예약', 'scheduled', null, null)`);
  // 키트 워드프레스
  await d.exec(`insert into public.wba_posts (user_id, platform, title, html, excerpt, status, remote_url, published_at, blog_ref) values
    ('${ADMIN}', 'wordpress', '워드프레스 공개', '<p>워드</p>', null, 'published', 'https://blog.wonderfulodyssey.com/a/', '2026-12-07T00:00:00Z', 'https://blog.wonderfulodyssey.com'),
    ('${ADMIN}', 'wordpress', '워드프레스 초안', '<p>초안</p>', null, 'draft', 'https://blog.wonderfulodyssey.com/?p=9', null, 'https://blog.wonderfulodyssey.com'),
    ('${ADMIN}', 'wordpress', '워드프레스 예약', '<p>예약</p>', null, 'scheduled', 'https://blog.wonderfulodyssey.com/b/', null, 'https://blog.wonderfulodyssey.com'),
    ('${ADMIN}', 'wordpress', '워드프레스 초안 되돌림', '<p>되돌림</p>', null, 'draft', 'https://blog.wonderfulodyssey.com/c/', '2026-12-06T00:00:00Z', 'https://blog.wonderfulodyssey.com'),
    ('${ADMIN}', 'wordpress', '워드프레스 모름', '<p>모름</p>', null, 'uncertain', 'https://blog.wonderfulodyssey.com/d/', '2026-12-06T00:00:00Z', 'https://blog.wonderfulodyssey.com')`);
}

const titles = (rows: J[]) => rows.map((r) => (r.title ?? r.text) as string).sort();
const readFrom = (d: Db) => async (ch: LatestContentChannel, limit: number): Promise<ChannelRead> => ({ rows: await cand(d, ch, limit) });

describe("최신콘텐츠 공개 후보", () => {
  it("채널마다 공개 글만, 제외 경우 모두 빠짐(워드프레스 draft·허브 워드프레스·티스토리 인계만 포함)", async () => {
    const d = await db();
    await seed(d);
    expect(titles(await cand(d, "naver_blog"))).toEqual(["네이버 공개"]);
    expect(titles(await cand(d, "tistory"))).toEqual(["티스토리 공개"]);
    expect(titles(await cand(d, "wordpress"))).toEqual(["워드프레스 공개"]);
    expect(titles(await cand(d, "instagram"))).toEqual(["인스타 공개", "카드뉴스"]);
    expect(titles(await cand(d, "threads"))).toEqual(["키트 쓰레드 새 게시", "허브 쓰레드"]);
    const wp = (await cand(d, "wordpress"))[0]!;
    expect(wp.site).toBe("https://blog.wonderfulodyssey.com");
    expect(Object.keys(wp).sort()).toEqual(["published_at", "ref", "site", "source", "text", "title", "url"]);
    await d.close();
  });

  it("쓰레드 시각은 트리거만: 넣을 때 비움·published로 바뀔 때 now()·그 뒤 수정은 옛 값", async () => {
    const d = await db();
    await d.exec(`insert into public.threads_posts (id, user_id, content, status, published_at) values ('20000000-0000-4000-8000-000000000001', '${ADMIN}', 'a', 'published', '2020-01-01')`);
    const at = async () => ((await d.query(`select published_at from public.threads_posts where id = '20000000-0000-4000-8000-000000000001'`)).rows[0] as J).published_at;
    expect(await at()).toBeNull();
    await d.exec(`update public.threads_posts set status = 'draft' where id = '20000000-0000-4000-8000-000000000001'`);
    await d.exec(`update public.threads_posts set status = 'published' where id = '20000000-0000-4000-8000-000000000001'`);
    const first = await at();
    expect(first).not.toBeNull();
    await d.exec(`update public.threads_posts set published_at = '2030-01-01', content = 'b' where id = '20000000-0000-4000-8000-000000000001'`);
    expect(String(await at())).toBe(String(first));
    await d.close();
  });

  it("실행은 service_role만, 채널 이름 틀리면 22023, 상한 지킴", async () => {
    const d = await db();
    await seed(d);
    for (const role of ["anon", "authenticated"] as const) {
      const r = await run(d, role, ADMIN, "select public.latest_content_candidates('threads', 10)");
      expect(r.code, role).toBe("42501");
    }
    expect((await run(d, "service_role", null, "select public.latest_content_candidates('blog', 10)")).code).toBe("22023");
    expect((await run(d, "service_role", null, "select public.latest_content_candidates(null, 10)")).code).toBe("22023");
    expect((await cand(d, "threads", 1)).length).toBe(1);
    expect((await run(d, "service_role", null, "select private.latest_content_admin(null)")).ok).toBe(false);
    await d.close();
  });

  it("판정부: 승인 주입 전 기본 비공개(채널 ok 0) · 승인 주입 시 다섯 채널 최신순 통합", async () => {
    const d = await db();
    await seed(d);
    const now = new Date(Date.now() + 60_000); // 키트 쓰레드 시각은 트리거 now()
    const closed = await loadLatestContent({ readChannel: readFrom(d) }, now);
    expect(closed.posts).toEqual([]);
    for (const c of LATEST_CONTENT_CHANNELS) expect(closed.channels[c]).toEqual({ state: "ok", count: 0 });

    const open = await loadLatestContent({ readChannel: readFrom(d), isApproved: () => true }, now);
    expect(open.posts.map((p) => `${p.channel} ${p.title ?? p.summary}`)).toEqual([
      "threads 키트 쓰레드 새 게시",
      "tistory 티스토리 공개",
      "naver_blog 네이버 공개",
      "threads 허브 쓰레드",
      "instagram 인스타 공개",
      "instagram 카드뉴스",
      "wordpress 워드프레스 공개",
    ]);
    expect(open.excluded).toEqual({});
    expect(open.channels.threads).toEqual({ state: "ok", count: 2 });
    // 판정 시각보다 늦은 발행 시각은 제외
    const past = await loadLatestContent({ readChannel: readFrom(d), isApproved: () => true }, new Date("2026-12-10T02:00:00Z"));
    expect(past.posts.map((p) => p.channel).sort()).toEqual(["instagram", "instagram", "naver_blog", "threads", "wordpress"]);
    expect(past.excluded.threads?.time_invalid_or_future).toBe(1);
    expect(past.excluded.tistory?.time_invalid_or_future).toBe(1);
    expect(open.channels.wordpress).toEqual({ state: "ok", count: 1 });
    await d.close();
  });

  it("한 채널 함수 실패는 그 채널만 error, 다른 채널은 그대로", async () => {
    const d = await db();
    await seed(d);
    const read = readFrom(d);
    const r = await loadLatestContent(
      { readChannel: async (c, l) => (c === "instagram" ? { error: true } : read(c, l)), isApproved: () => true },
      new Date("2026-12-11T00:00:00Z"),
    );
    expect(r.channels.instagram).toEqual({ state: "error" });
    expect(r.channels.naver_blog).toEqual({ state: "ok", count: 1 });
    expect(r.posts.some((p) => p.channel === "instagram")).toBe(false);
    await d.close();
  });

  it("migration 머리말의 되돌리기 문장 뒤 구조 = 네 migration(R3 둘 + R4 둘) 없는 DB", async () => {
    const SNAP = `select 'fn ' || n.nspname || '.' || p.proname || ' ' || md5(replace(p.prosrc, chr(13), '')) s from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')
      union all select 'col ' || n.nspname || '.' || c.relname || '.' || a.attname from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public', 'private') and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
      union all select 'trg ' || t.tgname from pg_trigger t join pg_class r on r.oid = t.tgrelid join pg_namespace n on n.oid = r.relnamespace where n.nspname in ('public', 'private') and not t.tgisinternal
      order by 1`;
    const snap = async (d: Db) => (await d.query(SNAP)).rows.map((r) => (r as J).s).join("\n");
    const base = await db([MIG_A, MIG_B, MIG_C, MIG_D]);
    const want = await snap(base);
    await base.close();
    const d = await db();
    const undo = (f: string) => {
      const lines = rd(`supabase/migrations/${f}`).split("\n");
      const i = lines.findIndex((l) => l.startsWith("-- 되돌리기:"));
      const out = [lines[i]!.replace("-- 되돌리기:", "")];
      for (let k = i + 1; k < lines.length && lines[k]!.startsWith("--          "); k++) out.push(lines[k]!.slice(2));
      return out.join("\n");
    };
    // R4 노출 중지(머리말 "-- 되돌리기(" 아래 "-- drop " 줄들)
    const c = rd(`supabase/migrations/${MIG_C}`).split("\n");
    const ci = c.findIndex((l) => l.startsWith("-- 되돌리기("));
    const drops: string[] = [];
    for (let k = ci + 1; k < c.length && c[k]!.startsWith("-- drop "); k++) drops.push(c[k]!.slice(3));
    expect(drops.length).toBe(9);
    await d.exec(drops.join("\n"));
    // R4 홈 단추 칸: 20261211160000의 검사 함수 본문을 다시 적용
    const h = rd("supabase/migrations/20261211160000_home_content.sql");
    const hi = h.indexOf("create or replace function private.home_content_check(p jsonb)");
    await d.exec(h.slice(hi, h.indexOf("end $$;", hi) + "end $$;".length));
    await d.exec(undo(MIG_B));
    await d.exec(undo(MIG_A));
    expect(await snap(d)).toBe(want);
    await d.close();
  });
});
