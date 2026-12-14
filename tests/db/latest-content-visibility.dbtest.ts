/**
 * 최신콘텐츠 R4 자동 노출·노출 중지(Claude-back, 2026-12-12). migration 20261212100000을 합성 자료로.
 * 계약 BE-LATEST-CONTENT-R4-CONTRACT-20261212-CC-BACKEND-01.
 * - 발행 확인 글은 바로 공개, 중지한 글은 정렬·상한 앞에서 빠진다(최신 40개 중지 + 오래된 공개 글 회귀).
 * - 중지·다시 노출은 승인된 관리자만, 즉시 반영, 감사(추가만).
 * - 관리자 목록: 첫 응답(최신 30 ∪ 공개 중 최신 30 ∪ 중지 앞 500), 쪽 넘김(중지 글만, 쪽 사이 겹침 없음), 수.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { emptyDb, migrationFiles, run, type Db } from "./harness.mjs";
import { httpsUrl, loadLatestContent, normalizedUrl } from "@/server/public-feed/latest-content-core";
import { loadLatestContentAdmin, runLatestContentVisibility, type LatestContentAdminDeps } from "@/server/latest-content/admin-run";
import { INITIAL_LATEST_CONTENT_VISIBILITY_STATE, parseLatestContentVisibilityForm } from "@/server/latest-content/admin-core";
import { HOME_CONTENT_DEFAULTS, parseHomeContent } from "@/lib/content/home-content";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
type J = Record<string, unknown>;
const rd = (p: string) => readFileSync(join(ROOT, p), "utf8");
const ADMIN = "00000000-0000-4000-8000-00000000e0a1";
const ADMIN2 = "00000000-0000-4000-8000-00000000e0a2"; // admin 역할이지만 승인 안 됨
const MEMBER = "00000000-0000-4000-8000-00000000e0b1";
const tid = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// n이 클수록 오래된 글(1번이 가장 최신)
const at = (n: number) => new Date(Date.UTC(2026, 10, 30, 12) - n * 60_000).toISOString();

async function db(): Promise<Db> {
  const d = await emptyDb();
  await d.exec(rd("tests/db/supabase-stub.sql"));
  await d.exec(rd("tests/db/storage-real-standin.sql"));
  for (const f of migrationFiles()) await d.exec(readFileSync(f, "utf8"));
  await d.exec(rd("supabase/operations/publish-hub-images/APPLY.sql"));
  await d.exec(`insert into auth.users (id, email_confirmed_at) values ('${ADMIN}', now()), ('${ADMIN2}', now()), ('${MEMBER}', now());
    update public.profiles set approval_status = 'approved' where id in ('${ADMIN}', '${MEMBER}');
    insert into public.role_assignments (user_id, role) values ('${ADMIN}', 'admin'), ('${ADMIN2}', 'admin');`);
  return d;
}

/** 키트 쓰레드 공개 글 n개(1..count, 합성: 보호 트리거 건너뜀). */
async function threads(d: Db, count: number, from = 1) {
  await d.exec("set session_replication_role = replica");
  await d.exec(`insert into public.threads_posts (id, user_id, content, status, threads_post_id, threads_permalink, published_at)
    select ('40000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '${ADMIN}', '쓰레드 ' || g, 'published', 'P' || g,
           'https://www.threads.net/@w/post/P' || g, timestamptz '2026-11-30T12:00:00Z' - make_interval(mins => g)
      from generate_series(${from}, ${from + count - 1}) g`);
  await d.exec("set session_replication_role = origin");
}

/** 로그인한 사용자로 실행하고 커밋(저장이 남아야 하는 노출 변경용). */
async function asUser(d: Db, uid: string, sql: string, params: unknown[] = []): Promise<{ ok: boolean; row?: J; code?: string }> {
  await d.exec("begin");
  try {
    await d.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
    await d.exec("set local role authenticated");
    const r = await d.query(sql, params);
    await d.exec("commit");
    return { ok: true, row: r.rows[0] as J };
  } catch (e) {
    await d.exec("rollback");
    return { ok: false, code: String((e as { code?: string }).code) };
  }
}
const setHidden = async (d: Db, ch: string, src: string, ref: string, hidden: boolean, uid = ADMIN) => {
  const r = await asUser(d, uid, "select public.latest_content_admin_set_hidden($1, $2, $3, $4) r", [ch, src, ref, hidden]);
  return r.ok ? { ok: true, ...(r.row!.r as J) } : r;
};
const list = async (d: Db, ch: string, mode: string, offset: number | null = null) => {
  const r = await run(d, "authenticated", ADMIN, "select public.latest_content_admin_list($1, $2, $3) r", [ch, mode, offset]);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return (r.rows[0] as J).r as { shown: number; hidden: number; items: J[] };
};
const cand = async (d: Db, ch: string, limit = 12) => {
  const r = await run(d, "service_role", null, "select public.latest_content_candidates($1, $2) r", [ch, limit]);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return (r.rows[0] as J).r as J[];
};
const refs = (rows: J[]) => rows.map((r) => r.ref as string);

describe("최신콘텐츠 R4 자동 노출·노출 중지", () => {
  it("발행 확인 글은 바로 공개, 최신 40개를 중지해도 오래된 공개 글 5개가 상한 앞에서 남는다", async () => {
    const d = await db();
    await threads(d, 45);
    expect(refs(await cand(d, "threads"))).toEqual(Array.from({ length: 12 }, (_, i) => tid(i + 1))); // 자동 노출, 최신순 12

    for (let n = 1; n <= 40; n++) expect(await setHidden(d, "threads", "kit", tid(n), true)).toMatchObject({ ok: true, changed: true, hidden: true });
    expect(refs(await cand(d, "threads"))).toEqual([41, 42, 43, 44, 45].map(tid));
    expect(refs(await cand(d, "threads", 2))).toEqual([41, 42].map(tid));

    // 공개 읽기 판정부(진입점과 같은 isApproved: 늘 true)로도 같은 결과
    const r = await loadLatestContent({
      readChannel: async (c, l) => ({ rows: c === "threads" ? await cand(d, c, l) : [] }),
      isApproved: () => true,
    }, new Date("2026-12-01T00:00:00Z"));
    expect(r.posts.map((p) => p.summary)).toEqual(["쓰레드 41", "쓰레드 42", "쓰레드 43", "쓰레드 44", "쓰레드 45"]);
    expect(r.channels.threads).toEqual({ state: "ok", count: 5 });

    // 관리자 첫 응답: 최신 30(모두 중지) ∪ 공개 중 5 ∪ 중지 40 = 45, 수 shown 5·hidden 40
    const o = await list(d, "threads", "overview");
    expect(o.shown).toBe(5);
    expect(o.hidden).toBe(40);
    expect(o.items.length).toBe(45);
    expect(new Set(refs(o.items)).size).toBe(45);
    expect(o.items.filter((x) => x.hidden === false).map((x) => x.ref)).toEqual([41, 42, 43, 44, 45].map(tid));
    expect(Object.keys(o.items[0]!).sort()).toEqual(["hidden", "published_at", "ref", "site", "source", "text", "title", "url"]);
    await d.close();
  });

  it("다시 노출은 즉시 반영, 같은 요청 두 번은 changed=false, 감사는 바뀐 것만·추가만", async () => {
    const d = await db();
    await threads(d, 3);
    expect(await setHidden(d, "threads", "kit", tid(1), true)).toMatchObject({ changed: true });
    expect(await setHidden(d, "threads", "kit", tid(1), true)).toMatchObject({ ok: true, changed: false, hidden: true });
    expect(refs(await cand(d, "threads"))).toEqual([2, 3].map(tid));
    expect(await setHidden(d, "threads", "kit", tid(1), false)).toMatchObject({ ok: true, changed: true, hidden: false });
    expect(refs(await cand(d, "threads"))).toEqual([1, 2, 3].map(tid));
    expect(await setHidden(d, "threads", "kit", tid(2), false)).toMatchObject({ ok: true, changed: false });
    const ev = (await d.query(`select action, channel, source, ref, url, actor_id from private.latest_content_visibility_events order by id`)).rows as J[];
    expect(ev).toEqual([
      { action: "hide", channel: "threads", source: "kit", ref: tid(1), url: "https://www.threads.net/@w/post/P1", actor_id: ADMIN },
      { action: "show", channel: "threads", source: "kit", ref: tid(1), url: "https://www.threads.net/@w/post/P1", actor_id: ADMIN },
    ]);
    for (const sql of ["update private.latest_content_visibility_events set action = 'hide'", "delete from private.latest_content_visibility_events", "truncate private.latest_content_visibility_events"]) {
      await expect(d.exec(sql), sql).rejects.toThrow(/APPEND_ONLY/);
    }
    await d.close();
  });

  it("권한: 회원·미승인 관리자·익명·service_role은 못 함, 틀린 값 22023, 자격 없는 글 중지는 P0002", async () => {
    const d = await db();
    await threads(d, 1);
    await d.exec(`insert into public.threads_posts (id, user_id, content, status) values ('${tid(900)}', '${ADMIN}', '초안', 'draft')`);
    expect(await setHidden(d, "threads", "kit", tid(1), true, MEMBER)).toMatchObject({ ok: false, code: "42501" });
    expect(await setHidden(d, "threads", "kit", tid(1), true, ADMIN2)).toMatchObject({ ok: false, code: "42501" });
    for (const role of ["anon", "service_role"] as const) {
      expect((await run(d, role, ADMIN, `select public.latest_content_admin_set_hidden('threads', 'kit', '${tid(1)}', true)`)).code, role).toBe("42501");
      expect((await run(d, role, ADMIN, "select public.latest_content_admin_list('threads', 'overview', null)")).code, role).toBe("42501");
    }
    expect((await run(d, "authenticated", MEMBER, "select public.latest_content_admin_list('threads', 'overview', null)")).code).toBe("42501");
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      expect((await run(d, role, ADMIN, "select * from private.latest_content_hidden")).code, role).toBe("42501");
      expect((await run(d, role, ADMIN, "select * from private.latest_content_rows('threads', 'all', 1, 0, null, null)")).code, role).toBe("42501");
    }
    expect(await setHidden(d, "blog", "kit", tid(1), true)).toMatchObject({ ok: false, code: "22023" });
    expect(await setHidden(d, "threads", "x", tid(1), true)).toMatchObject({ ok: false, code: "22023" });
    expect(await setHidden(d, "threads", "kit", "", true)).toMatchObject({ ok: false, code: "22023" });
    expect(await setHidden(d, "threads", "kit", "a".repeat(81), true)).toMatchObject({ ok: false, code: "22023" });
    expect((await asUser(d, ADMIN, "select public.latest_content_admin_set_hidden('threads', 'kit', $1, null)", [tid(1)])).code).toBe("22023");
    expect((await run(d, "authenticated", ADMIN, "select public.latest_content_admin_list('threads', 'page', null)")).code).toBe("22023");
    expect((await run(d, "authenticated", ADMIN, "select public.latest_content_admin_list('threads', 'hidden_page', -1)")).code).toBe("22023");
    expect(await setHidden(d, "threads", "kit", tid(900), true)).toMatchObject({ ok: false, code: "P0002" }); // 초안
    expect(await setHidden(d, "instagram", "kit", tid(1), true)).toMatchObject({ ok: false, code: "P0002" }); // 다른 채널
    expect(await setHidden(d, "threads", "hub", tid(1), true)).toMatchObject({ ok: false, code: "P0002" }); // 다른 출처
    expect(Number(((await d.query("select count(*) n from private.latest_content_hidden")).rows[0] as J).n)).toBe(0);
    await d.close();
  });

  it("주소가 같은 허브·키트 글은 함께 빠지고, 어느 쪽에서 다시 노출해도 둘 다 돌아온다", async () => {
    const d = await db();
    await threads(d, 1);
    await d.exec("set session_replication_role = replica");
    const item = ((await d.query(`insert into public.publish_hub_items (created_by, updated_by, title, body_html) values ('${ADMIN}', '${ADMIN}', '허브 같은 주소', '<p>x</p>') returning id`)).rows[0] as J).id;
    const target = ((await d.query(`insert into public.publish_hub_targets (item_id, platform, status, external_url, published_at, created_by)
      values ($1, 'threads', 'published', 'https://www.threads.net/@w/post/P1', '2026-11-29T00:00:00Z', '${ADMIN}') returning id`, [item])).rows[0] as J).id as string;
    await d.exec("set session_replication_role = origin");
    expect((await cand(d, "threads")).length).toBe(2);
    await setHidden(d, "threads", "kit", tid(1), true);
    expect(await cand(d, "threads")).toEqual([]);
    expect((await list(d, "threads", "overview")).items.map((x) => x.hidden)).toEqual([true, true]);
    expect(await setHidden(d, "threads", "hub", target, false)).toMatchObject({ ok: true, changed: true });
    expect((await cand(d, "threads")).length).toBe(2);
    await d.close();
  });

  it("표기만 다른 같은 글(끝 빗금·조각·호스트 대소문자)도 함께 빠지고 함께 돌아온다 — 앱이 공개 id 하나로 합치는 행", async () => {
    // Codex-test TEST-BE-LATEST-CONTENT-R4-3D8E999F 재현: 키트 기본 주소 + 허브 '/#조각' 주소
    const d = await db();
    await threads(d, 1);
    await d.exec("set session_replication_role = replica");
    const item = ((await d.query(`insert into public.publish_hub_items (created_by, updated_by, title, body_html) values ('${ADMIN}', '${ADMIN}', '허브 다른 표기', '<p>x</p>') returning id`)).rows[0] as J).id;
    const target = ((await d.query(`insert into public.publish_hub_targets (item_id, platform, status, external_url, published_at, created_by)
      values ($1, 'threads', 'published', 'https://WWW.Threads.net/@w/post/P1/#reply', '2026-11-30T12:30:00Z', '${ADMIN}') returning id`, [item])).rows[0] as J).id as string;
    await d.exec("set session_replication_role = origin");
    const pub = async () => (await loadLatestContent({
      readChannel: async (c, l) => ({ rows: c === "threads" ? await cand(d, c, l) : [] }),
      isApproved: () => true,
    }, new Date("2026-12-01T00:00:00Z"))).posts;
    expect((await cand(d, "threads")).length).toBe(2);
    expect((await pub()).length).toBe(1); // 앱은 하나로 합친다
    // 키트 쪽(오래된 행)을 중지 → 허브 행도 빠져 공개 0
    expect(await setHidden(d, "threads", "kit", tid(1), true)).toMatchObject({ ok: true, changed: true });
    expect(await cand(d, "threads")).toEqual([]);
    expect(await pub()).toEqual([]);
    expect((await list(d, "threads", "overview")).items.map((x) => x.hidden)).toEqual([true, true]);
    // 허브 쪽에서 다시 노출 → 둘 다 돌아옴
    expect(await setHidden(d, "threads", "hub", target, false)).toMatchObject({ ok: true, changed: true });
    expect((await cand(d, "threads")).length).toBe(2);
    expect((await pub()).length).toBe(1);
    // 허브 쪽을 중지해도 마찬가지
    await setHidden(d, "threads", "hub", target, true);
    expect(await pub()).toEqual([]);
    await d.close();
  });

  it("DB 주소 열쇠는 앱 normalizedUrl과 같은 값(공개 판정을 통과하는 표본)", async () => {
    const d = await db();
    const samples = [
      "https://www.threads.net/@w/post/P1", "https://www.threads.net/@w/post/P1/", "https://WWW.Threads.NET/@w/post/P1/#x",
      "https://www.threads.net/@w/post/P1#", "https://www.threads.net/@w/post/P1?", "https://www.threads.net/@w/post/P1/?a=1&B=2#f",
      "https://blog.naver.com", "https://blog.naver.com/", "https://blog.naver.com?x=1", "https://blog.naver.com//",
      "https://blog.naver.com:443/wonder/1", "HTTPS://blog.naver.com/Wonder/1/", "https://wonder.tistory.com/12//",
      "https://www.instagram.com/p/AbC_-1/", "https://blog.example.com/2026/12/12/%ED%95%9C%EA%B8%80/",
    ];
    const r = await run(d, null, null, "select private.latest_content_url_key(u) k from unnest($1::text[]) with ordinality t(u, i) order by i", [samples]);
    const app = samples.map((s) => { const u = httpsUrl(s); expect(u).not.toBeNull(); return normalizedUrl(u!); });
    expect((r.rows as J[]).map((x) => x.k)).toEqual(app);
    await d.close();
  });

  it("자격을 잃은 중지 글은 목록·수에서 빠지고, 다시 노출(기록 지우기)은 된다", async () => {
    const d = await db();
    await threads(d, 2);
    await setHidden(d, "threads", "kit", tid(1), true);
    await d.exec(`update public.threads_posts set status = 'failed' where id = '${tid(1)}'`);
    const o = await list(d, "threads", "overview");
    expect([o.shown, o.hidden, refs(o.items)]).toEqual([1, 0, [tid(2)]]);
    expect(await setHidden(d, "threads", "kit", tid(1), false)).toMatchObject({ ok: true, changed: true });
    expect(Number(((await d.query("select count(*) n from private.latest_content_hidden")).rows[0] as J).n)).toBe(0);
    await d.close();
  });

  it("중지 글 쪽 넘김: 1쪽 500·2쪽 20, 쪽 사이 겹침 없음, 모두 hidden, counts는 항목 없음, 가장 오래된 중지 글 다시 노출", async () => {
    const d = await db();
    await threads(d, 520);
    await d.exec(`insert into private.latest_content_hidden (channel, source, ref, url, hidden_by)
      select 'threads', 'kit', id::text, threads_permalink, '${ADMIN}' from public.threads_posts`);
    const o = await list(d, "threads", "overview");
    expect([o.shown, o.hidden, o.items.length]).toEqual([0, 520, 500]);
    const p1 = await list(d, "threads", "hidden_page", 0);
    const p2 = await list(d, "threads", "hidden_page", 500);
    expect([p1.items.length, p2.items.length]).toEqual([500, 20]);
    expect([...p1.items, ...p2.items].every((x) => x.hidden === true)).toBe(true);
    const k1 = new Set(refs(p1.items));
    expect(refs(p2.items).filter((k) => k1.has(k))).toEqual([]);
    expect(new Set([...refs(p1.items), ...refs(p2.items)]).size).toBe(520);
    expect(refs(p2.items)).toEqual(Array.from({ length: 20 }, (_, i) => tid(501 + i)));
    expect(refs(p1.items)).toEqual(refs(o.items)); // 첫 응답의 중지 앞 500 = 1쪽
    const c = await list(d, "threads", "counts");
    expect([c.shown, c.hidden, c.items]).toEqual([0, 520, []]);
    expect((await list(d, "threads", "hidden_page", 1000)).items).toEqual([]);

    expect(await cand(d, "threads")).toEqual([]);
    expect(await setHidden(d, "threads", "kit", tid(520), false)).toMatchObject({ changed: true });
    expect(refs(await cand(d, "threads"))).toEqual([tid(520)]);
    expect((await list(d, "threads", "hidden_page", 500)).items.length).toBe(19);
    await d.close();
  });

  it("다른 채널·출처 행은 서로 영향 없음(인스타 키트 카드뉴스 ref 접두사)", async () => {
    const d = await db();
    await d.exec(`insert into public.insta_posts (id, user_id, caption, status, ig_permalink, published_at) values
      ('${tid(1)}', '${ADMIN}', '인스타', 'published', 'https://www.instagram.com/p/A1/', '${at(1)}')`);
    await d.exec(`insert into public.cns_insta_posts (id, user_id, title, caption, status, permalink, published_at) values
      ('${tid(1)}', '${ADMIN}', '카드', '카드 설명', 'published', 'https://www.instagram.com/p/C1/', '${at(2)}')`);
    expect(refs(await cand(d, "instagram"))).toEqual([`p:${tid(1)}`, `c:${tid(1)}`]);
    expect(await setHidden(d, "instagram", "kit", tid(1), true)).toMatchObject({ ok: false, code: "P0002" }); // 접두사 없는 ref
    await setHidden(d, "instagram", "kit", `c:${tid(1)}`, true);
    expect(refs(await cand(d, "instagram"))).toEqual([`p:${tid(1)}`]);
    await d.close();
  });

  it("관리자 실행부를 실제 DB 함수에 붙임: 목록 key로 중지하면 공개에서 즉시 빠지고 다시 노출하면 돌아온다", async () => {
    const d = await db();
    await threads(d, 3);
    const deps: LatestContentAdminDeps = {
      resolveAdmin: async () => ({ ok: true }),
      getClient: async () => ({
        async rpc(fn, params) {
          const names = Object.keys(params ?? {});
          const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) r`;
          const r = await asUser(d, ADMIN, sql, names.map((n) => params![n]));
          return r.ok ? { data: r.row!.r, error: null } : { data: null, error: { code: r.code } };
        },
      }),
    };
    const a = await loadLatestContentAdmin(deps);
    expect(a.status).toBe("ok");
    if (a.status !== "ok") return;
    expect(a.data.channels.threads).toEqual({ state: "ok", shown: 3, hidden: 0, hiddenMore: false });
    const first = a.data.items[0]!;
    expect([first.channel, first.summary, first.hidden]).toEqual(["threads", "쓰레드 1", false]);
    const fd = (hidden: "1" | "0") => ({ get: (k: string) => (k === "key" ? first.key : k === "hidden" ? hidden : null) });
    const st = await runLatestContentVisibility(deps, parseLatestContentVisibilityForm(fd("1")), INITIAL_LATEST_CONTENT_VISIBILITY_STATE);
    expect(st).toEqual({ notice: "hidden", key: first.key, seq: 1 });
    expect(refs(await cand(d, "threads"))).toEqual([2, 3].map(tid));
    const b = await loadLatestContentAdmin(deps);
    expect(b.status === "ok" && b.data.items.find((x) => x.key === first.key)!.hidden).toBe(true);
    expect(await runLatestContentVisibility(deps, parseLatestContentVisibilityForm(fd("0")), st)).toEqual({ notice: "shown", key: first.key, seq: 2 });
    expect(refs(await cand(d, "threads"))).toEqual([1, 2, 3].map(tid));
    // 회원 계정 client면 목록 전체 거부
    const member: LatestContentAdminDeps = { ...deps, getClient: async () => ({ async rpc(fn, params) {
      const r = await run(d, "authenticated", MEMBER, `select public.${fn}($1, $2, $3) r`, [params!.p_channel, params!.p_mode, params!.p_hidden_offset]);
      return r.ok ? { data: (r.rows[0] as J).r, error: null } : { data: null, error: { code: r.code } };
    } }) };
    expect(await loadLatestContentAdmin(member)).toEqual({ status: "denied" });
    await d.close();
  });

  it("홈 단추 글자 칸(20261212100100): 옛 7개 키 저장 자료 통과, 8개 키 저장·공개, 틀린 값은 막힘", async () => {
    const d = await db();
    const chk = async (c: unknown) => ((await d.query("select private.home_content_check($1::jsonb) e", [JSON.stringify(c)])).rows[0] as J).e;
    const stored = ((await d.query("select content from private.home_content")).rows[0] as J).content as { hero: J; metrics: J };
    expect(Object.keys(stored.hero).includes("ctaLabel")).toBe(false);
    expect(await chk(stored)).toBeNull();
    const withCta = (v: unknown) => ({ ...stored, hero: { ...stored.hero, ctaLabel: v } });
    expect(await chk(withCta("최신 글 보기"))).toBeNull();
    expect(await chk(withCta("가".repeat(30)))).toBeNull();
    expect(await chk(withCta("가".repeat(31)))).toBe("TOO_LONG");
    expect(await chk(withCta(""))).toBe("TOO_LONG");
    expect(await chk(withCta(" 보기"))).toBe("TOO_LONG");
    expect(await chk(withCta(null))).toBe("INVALID_SHAPE");
    expect(await chk(withCta(3))).toBe("INVALID_SHAPE");
    expect(await chk({ ...stored, hero: { ...stored.hero, ctaLabel: "보기", extra: "x" } })).toBe("INVALID_SHAPE");
    expect(await chk({ ...stored, hero: {} })).toBe("INVALID_SHAPE");
    const noNote: J = { ...stored.hero };
    delete noNote.note;
    expect(await chk({ ...stored, hero: { ...noNote, ctaLabel: "보기" } })).toBe("INVALID_SHAPE");

    // 지금 공개 읽기(옛 7개 키·옛 안내문) → 앱이 올려 읽으면 새 기본값과 같다
    // 단 12-14 확정 문구(DEC-HOME-HERO-COPY-20261214)로 바뀐 제목·소개·출항일은 migration 기본 행의 옛 초기값 그대로 보인다
    const pub = async () => ((await run(d, "anon", null, "select public.home_content_public() r")).rows[0] as J).r;
    const seedHero = { titleLines: stored.hero.titleLines, lead: stored.hero.lead, departureDate: stored.hero.departureDate };
    expect(seedHero).toEqual({ titleLines: ["지구 한 바퀴,", "페달로 잇는", "mission"], lead: "원더풀의 자전거 세계일주 도전 계획. 자전거 한 대로 대륙과 마을을 잇는 길을 준비하고, 그 이야기를 블로그·Threads·Instagram에 남길 계획입니다.", departureDate: "TBD" });
    expect(parseHomeContent(await pub())).toEqual({ ...HOME_CONTENT_DEFAULTS, hero: { ...HOME_CONTENT_DEFAULTS.hero, ...seedHero } });
    // 관리자 저장(8개 키) → 바뀐 키 기록, 공개에 그대로
    const content = { hero: { ...stored.hero, ctaLabel: "새 글 모아 보기" }, metrics: stored.metrics };
    const saved = await asUser(d, ADMIN, "select public.home_content_admin_save($1::jsonb, 1, null) r", [JSON.stringify(content)]);
    expect(saved).toMatchObject({ ok: true, row: { r: { changed: true, version: 2 } } });
    expect(((await d.query("select changed_keys from private.home_content_events order by id desc limit 1")).rows[0] as J).changed_keys).toEqual(["hero.ctaLabel"]);
    expect(parseHomeContent(await pub())!.hero.ctaLabel).toBe("새 글 모아 보기");
    await d.close();
  });
});
