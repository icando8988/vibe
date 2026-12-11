/**
 * 티스토리 수동 발행 대기 목록 publish_hub_list_tistory_queue(20261210170000, 읽기만). 가짜 자료만.
 * 개수 제한 전에 거름(최신 원문 200건 밖의 대기 포함), 보관 원문·다른 상태·다른 채널 제외, 대기 시작(묶음 prepared_at, 없으면 줄 updated_at)
 * 오래된 순과 같은 시각의 줄 번호 순, 복사 시각, 다음 목록 이어 읽기(빠짐·겹침 없음), 목록 칸만, 입력 검사, 관리자·권한.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, type Db } from "./harness.mjs";
import { isDbTimestamptz, parseTistoryQueueCursor } from "../../src/lib/publish-hub/tistory-cursor";

const ADMIN = "00000000-0000-4000-8000-00000000c1a1";
const OTHER = "00000000-0000-4000-8000-00000000c1a2"; // 승인 회원이지만 관리자 아님
const ADMIN2 = "00000000-0000-4000-8000-00000000c1a3";
const W = "hub-worker:1";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = Record<string, any>;
const uid = (prefix: string, n: number) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ITEM = (n: number) => uid("10000000", n);
const TGT = (n: number) => uid("20000000", n);
const T0 = "2026-11-01T00:00:00.000Z";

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
const queue = (limit: number, afterAt: string | null = null, afterId: string | null = null, actor = ADMIN) =>
  svc("publish_hub_list_tistory_queue", [actor, limit, afterAt, afterId]);
/** 다음 목록을 끝까지 이어 읽은 줄 번호들 */
async function readAll(limit: number): Promise<string[]> {
  const out: string[] = [];
  let cur: J | null = null;
  for (let i = 0; i < 100; i++) {
    const r = await queue(limit, cur?.waiting_since ?? null, cur?.target_id ?? null);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    out.push(...(r.rows as J[]).map((x) => x.target_id as string));
    cur = r.next_cursor as J | null;
    if (!cur) return out;
  }
  throw new Error("다음 목록이 끝나지 않음");
}
const minutes = (m: number) => new Date(Date.parse(T0) + m * 60_000).toISOString();

/**
 * 자료(소유자 권한, 대상 줄 막기 트리거를 잠시 끔):
 * - 원문 1~205: 만든 때가 번호 클수록 최근(원문 1이 가장 오래됨 → 최신 200건 밖). 원문마다 쓰레드 초안 줄 하나.
 * - 티스토리 대기 줄: 원문 1(묶음 prepared +10분, 복사함 +20분), 원문 2(묶음 없음, 줄 updated +5분),
 *   원문 3·4(묶음 prepared +30분 같은 시각, 줄 번호 3 < 4), 원문 205(묶음 +1분, 최신 원문)
 * - 제외: 원문 5 보관(대기 줄 +0분), 원문 6 티스토리 발행됨, 원문 7 티스토리 초안, 원문 8 네이버 대기
 */
async function seed() {
  await db.query(
    `insert into public.publish_hub_items (id, title, created_by, updated_by, created_at, updated_at)
     select ('10000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '원문 ' || g, $1, $1,
            $2::timestamptz + make_interval(mins => g), $2::timestamptz + make_interval(mins => g)
       from generate_series(1, 205) g`,
    [ADMIN, T0],
  );
  await db.query("update public.publish_hub_items set archived_at = $2 where id = $1", [ITEM(5), T0]);
  await db.exec("alter table public.publish_hub_targets disable trigger publish_hub_targets_guard");
  try {
    await db.query(
      `insert into public.publish_hub_targets (id, item_id, platform, status, created_by)
       select ('30000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ('10000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'threads', 'draft', $1
         from generate_series(1, 205) g`,
      [ADMIN],
    );
    const rows: [number, string, string, number][] = [
      [1, "tistory", "needs_human", 0], [2, "tistory", "needs_human", 5], [3, "tistory", "needs_human", 0], [4, "tistory", "needs_human", 0],
      [205, "tistory", "needs_human", 0], [5, "tistory", "needs_human", 0], [6, "tistory", "published", 0], [7, "tistory", "draft", 0],
      [8, "naver_blog", "needs_human", 0],
    ];
    for (const [n, platform, status, upd] of rows) {
      await db.query(
        `insert into public.publish_hub_targets (id, item_id, platform, status, external_url, created_by, updated_at) values ($1, $2, $3, $4, $5, $6, $7)`,
        [TGT(n), ITEM(n), platform, status, status === "published" ? "https://x.tistory.com/1" : null, ADMIN, minutes(upd)],
      );
    }
  } finally {
    await db.exec("alter table public.publish_hub_targets enable trigger publish_hub_targets_guard");
  }
  const hash = "c".repeat(64);
  for (const [n, prep, copied] of [[1, 10, 20], [3, 30, null], [4, 30, null], [205, 1, null], [5, 0, null]] as [number, number, number | null][]) {
    await db.query(
      `insert into public.publish_hub_handoffs (target_id, title, html, tags, package_hash, target_version, prepared_at, copied_at, copied_by, copy_count)
       values ($1, '제목', '<p>본문 HTML</p>', '{여행}', $2, 1, $3, $4, $5, $6)`,
      [TGT(n), hash, minutes(prep), copied === null ? null : minutes(copied), copied === null ? null : ADMIN, copied === null ? 0 : 1],
    );
  }
}

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id, email_confirmed_at) values ('${ADMIN}', now()), ('${OTHER}', now()), ('${ADMIN2}', now());
     update public.profiles set approval_status = 'approved' where id in ('${ADMIN}', '${OTHER}', '${ADMIN2}');
     insert into public.role_assignments (user_id, role) values ('${ADMIN}', 'admin'), ('${ADMIN2}', 'admin');`,
  );
  await seed();
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("티스토리 수동 발행 대기 목록", () => {
  it("승인 관리자에게 다른 관리자가 만든 원문의 대기 건을 반환하지 않는다", async () => {
    expect(await queue(100, null, null, ADMIN2)).toMatchObject({ ok: true, total: 0, rows: [] });
  });
  it("개수 제한 전에 거른다: 최신 원문 200건 밖의 대기(원문 1)도 들어오고, 기존 목록 200건에는 없다", async () => {
    const list = await svc("publish_hub_list_items", [ADMIN, 200, false]);
    const ids = new Set((list.items as J[]).map((x) => x.id as string));
    expect(ids.has(ITEM(1))).toBe(false);
    const r = await queue(100);
    expect(r).toMatchObject({ ok: true, total: 5, next_cursor: null });
    expect((r.rows as J[]).map((x) => x.target_id)).toContain(TGT(1));
  });

  it("보관 원문·다른 상태·다른 채널은 빼고, 대기 시작 오래된 순·같은 시각은 줄 번호 순", async () => {
    const r = await queue(100);
    expect((r.rows as J[]).map((x) => x.target_id)).toEqual([TGT(205), TGT(2), TGT(1), TGT(3), TGT(4)]);
    for (const n of [5, 6, 7, 8]) expect((r.rows as J[]).some((x) => x.target_id === TGT(n))).toBe(false);
  });

  it("목록 칸만: 원문 번호·제목·대기 시작·묶음 시각·복사 시각(본문·HTML·태그 없음)", async () => {
    const rows = (await queue(100)).rows as J[];
    for (const x of rows) expect(Object.keys(x).sort()).toEqual(["copied_at", "item_id", "prepared_at", "target_id", "title", "waiting_since"]);
    const one = rows.find((x) => x.target_id === TGT(1))!;
    expect(one).toMatchObject({ item_id: ITEM(1), title: "원문 1", copied_at: expect.any(String), prepared_at: expect.any(String) });
    expect(Date.parse(one.waiting_since)).toBe(Date.parse(minutes(10)));
    expect(Date.parse(one.copied_at)).toBe(Date.parse(minutes(20)));
    const two = rows.find((x) => x.target_id === TGT(2))!;
    expect(two.prepared_at).toBeNull();
    expect(two.copied_at).toBeNull();
    expect(Date.parse(two.waiting_since)).toBe(Date.parse(minutes(5)));
    expect(JSON.stringify(rows)).not.toContain("본문 HTML");
  });

  it("다음 목록: 몇 개씩 읽어도 빠짐·겹침 없이 같은 순서, 마지막 쪽은 다음 위치 없음", async () => {
    const all = (await queue(100)).rows.map((x: J) => x.target_id);
    for (const n of [1, 2, 3, 4]) expect(await readAll(n)).toEqual(all);
    const first = await queue(2);
    expect(first.rows).toHaveLength(2);
    expect(first.total).toBe(5);
    expect(first.next_cursor).toMatchObject({ target_id: TGT(2) });
    // 같은 시각(원문 3·4) 사이에서 끊어도 이어진다
    const mid = await queue(1, minutes(30), TGT(3));
    expect((mid.rows as J[]).map((x) => x.target_id)).toEqual([TGT(4)]);
    expect(mid.next_cursor).toBeNull();
  });

  it("입력 검사: 개수 1~100, 다음 위치는 둘 다 있거나 둘 다 없음", async () => {
    for (const n of [0, 101, null]) expect(await svc("publish_hub_list_tistory_queue", [ADMIN, n, null, null])).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await queue(10, minutes(1), null)).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await queue(10, null, TGT(1))).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });

  it("승인 관리자만(아니면 42501), 함수는 service_role만 부른다", async () => {
    await expect(queue(10, null, null, OTHER)).rejects.toMatchObject({ code: "42501" });
    for (const role of ["anon", "authenticated"]) {
      await expect(svc("publish_hub_list_tistory_queue", [ADMIN, 10, null, null], role)).rejects.toThrow(/permission denied/);
    }
  });

  it("R3 다음 위치 검사: 여러 시간대에서 DB가 내보낸 글자는 모두 통과하고, 주소로 왕복해도 빠짐·겹침 없이 이어진다", async () => {
    const all = (await queue(100)).rows.map((x: J) => x.target_id);
    for (const tz of ["UTC", "Asia/Seoul", "Asia/Kathmandu", "America/St_Johns"]) {
      await db.exec(`set timezone to '${tz}'`);
      try {
        const out: string[] = [];
        let after: { waitingSince: string; targetId: string } | null = null;
        for (let i = 0; i < 10; i++) {
          const r = await queue(2, after?.waitingSince ?? null, after?.targetId ?? null);
          for (const row of r.rows as J[]) for (const k of ["waiting_since", "prepared_at", "copied_at"]) if (row[k] !== null) expect(isDbTimestamptz(row[k]), `${tz} ${row[k]}`).toBe(true);
          out.push(...(r.rows as J[]).map((x) => x.target_id as string));
          if (!r.next_cursor) break;
          // 화면처럼 주소 글자로 바꿔 다시 읽는다
          const sp = Object.fromEntries(new URLSearchParams({ after_at: r.next_cursor.waiting_since, after_id: r.next_cursor.target_id }));
          after = parseTistoryQueueCursor(sp);
          expect(after, `${tz} ${r.next_cursor.waiting_since}`).toEqual({ waitingSince: r.next_cursor.waiting_since, targetId: r.next_cursor.target_id });
        }
        expect(out, tz).toEqual(all);
      } finally {
        await db.exec("reset timezone");
      }
    }
  });

  it("R3 정밀도와 범위: 마이크로초·초 단위 오프셋 원문이 검사를 통과하고 DB에서 같은 시각, 검사가 막는 값은 DB도 거절", async () => {
    await db.exec("set timezone to 'Asia/Seoul'");
    try {
      const r = await db.query("select to_jsonb('2026-11-01 00:10:00.123456+00'::timestamptz) #>> '{}' v, to_jsonb('1900-01-01 00:00:00+00'::timestamptz) #>> '{}' lmt");
      const { v, lmt } = r.rows[0] as { v: string; lmt: string };
      expect(v).toBe("2026-11-01T09:10:00.123456+09:00");
      expect(lmt).toMatch(/^1900-01-01T08:27:52\+08:27:52$/);
      for (const s of [v, lmt]) {
        expect(isDbTimestamptz(s), s).toBe(true);
        const same = await db.query("select $1::timestamptz = $2::timestamptz ok, to_jsonb($1::timestamptz) #>> '{}' back", [s, s === v ? "2026-11-01 00:10:00.123456+00" : "1900-01-01 00:00:00+00"]);
        expect(same.rows[0]).toEqual({ ok: true, back: s });
      }
    } finally {
      await db.exec("reset timezone");
    }
    // 예전 검사(Date.parse)는 통과했지만 DB가 거절하던 값들: 새 검사가 먼저 막는다
    for (const s of ["12", "2026-02-30T00:00:00+00:00"]) {
      expect(isDbTimestamptz(s), s).toBe(false);
      await expect(db.query("select $1::timestamptz", [s]), s).rejects.toMatchObject({ code: expect.stringMatching(/^2200[78]$/) });
    }
  });

  it("읽기만: 부른 뒤에도 줄·묶음이 그대로", async () => {
    const before = await db.query("select count(*)::int n, max(updated_at) m from public.publish_hub_targets");
    const hb = await db.query("select count(*)::int n, count(copied_at)::int c from public.publish_hub_handoffs");
    await queue(3);
    expect((await db.query("select count(*)::int n, max(updated_at) m from public.publish_hub_targets")).rows).toEqual(before.rows);
    expect((await db.query("select count(*)::int n, count(copied_at)::int c from public.publish_hub_handoffs")).rows).toEqual(hb.rows);
  });
});

void W;
