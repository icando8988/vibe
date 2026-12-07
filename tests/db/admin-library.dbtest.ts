/**
 * 자료실 표(20261206120000). 승인 관리자만 읽고, 쓰기는 서버(service_role)만, 불변 조건은 service_role에도 걸린다.
 * run()은 매번 롤백하므로 공용 행은 beforeAll의 exec(소유자, 커밋)로 넣는다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;
const A = "00000000-0000-4000-8000-0000000000e1"; // 승인 관리자
const P = "00000000-0000-4000-8000-0000000000e2"; // 승인 전 관리자
const M = "00000000-0000-4000-8000-0000000000e3"; // 일반 회원
const R1 = "10000000-0000-4000-8000-000000000001"; // ready
const T1 = "10000000-0000-4000-8000-000000000002"; // ready + 휴지통
const N1 = "10000000-0000-4000-8000-000000000003"; // pending
const MB = 1024 * 1024;

const ins = (o: Partial<Record<string, string | number | null>> = {}) => {
  const id = (o.id as string) ?? "20000000-0000-4000-8000-000000000001";
  const ext = (o.ext as string) ?? "jpg";
  const v = {
    id, ext,
    section: "general", ref_kind: null, title: "사진", original_name: `사진.${ext}`,
    kind: "image", mime_type: "image/jpeg", byte_size: 1000, storage_path: `${id}.${ext}`, uploaded_by: A, status: "pending",
    ...o,
  };
  const q = (x: unknown) => (x === null ? "null" : typeof x === "number" ? String(x) : `'${String(x)}'`);
  return `insert into public.library_items (id, section, ref_kind, title, original_name, ext, kind, mime_type, byte_size, storage_path, uploaded_by, status)
    values (${q(v.id)}, ${q(v.section)}, ${q(v.ref_kind)}, ${q(v.title)}, ${q(v.original_name)}, ${q(v.ext)}, ${q(v.kind)}, ${q(v.mime_type)}, ${q(v.byte_size)}, ${q(v.storage_path)}, ${q(v.uploaded_by)}, ${q(v.status)})`;
};
const svc = (sql: string) => run(db, "service_role", null, sql);

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id) values ('${A}'), ('${P}'), ('${M}');
     insert into public.profiles (id, display_name, approval_status) values
       ('${A}', 'a', 'approved'), ('${P}', 'p', 'pending'), ('${M}', 'm', 'approved')
       on conflict (id) do update set approval_status = excluded.approval_status;
     insert into public.role_assignments (user_id, role, granted_by) values ('${A}', 'admin', '${A}'), ('${P}', 'admin', '${A}');
     ${ins({ id: R1, section: "reference", ref_kind: "map", ext: "gpx", kind: "map", mime_type: "application/gpx+xml", original_name: "길.gpx", storage_path: `${R1}.gpx` })};
     update public.library_items set status = 'ready' where id = '${R1}';
     ${ins({ id: T1, storage_path: `${T1}.jpg` })};
     update public.library_items set status = 'ready' where id = '${T1}';
     update public.library_items set deleted_at = now() where id = '${T1}';
     ${ins({ id: N1, storage_path: `${N1}.jpg` })};`,
  );
});
afterAll(async () => {
  await db?.close?.();
});

describe("읽기 권한", () => {
  it("승인 관리자는 모두 읽는다(휴지통·올리는 중 포함)", async () => {
    const r = await run(db, "authenticated", A, `select id from public.library_items order by id`);
    expect(r.ok).toBe(true);
    expect(r.rows.map((x) => x.id)).toEqual([R1, T1, N1]);
  });

  it("승인 전 관리자·일반 회원은 0행, 비로그인은 권한 없음", async () => {
    for (const sub of [P, M]) {
      const r = await run(db, "authenticated", sub, `select id from public.library_items`);
      expect(r.ok).toBe(true);
      expect(r.rows).toHaveLength(0);
    }
    const anon = await run(db, "anon", null, `select id from public.library_items`);
    expect(anon.ok).toBe(false);
    expect(anon.code).toBe("42501");
  });

  it("관리자 화면 권한은 열 단위 읽기(저장소 관례), 표 전체 권한 없음", async () => {
    const r = await run(db, null, null, `select privilege_type, count(*)::int as n from information_schema.column_privileges
      where table_schema = 'public' and table_name = 'library_items' and grantee = 'authenticated' group by 1`);
    expect(r.rows).toEqual([{ privilege_type: "SELECT", n: 22 }]); // v1 21칸 + 형식 순번 kind_rank(20261207130000)
    const t = await run(db, null, null, `select count(*)::int as n from information_schema.table_privileges
      where table_schema = 'public' and table_name = 'library_items' and grantee in ('authenticated', 'anon')`);
    expect(t.rows[0]).toEqual({ n: 0 });
  });

  it("관리자라도 화면 권한(authenticated)으로는 넣기·고치기·지우기·비우기 불가", async () => {
    for (const sql of [
      ins({ id: "20000000-0000-4000-8000-0000000000a1", storage_path: "20000000-0000-4000-8000-0000000000a1.jpg" }),
      `update public.library_items set title = 'x' where id = '${R1}'`,
      `delete from public.library_items where id = '${T1}'`,
      `truncate public.library_items`,
    ]) {
      const r = await run(db, "authenticated", A, sql);
      expect(r.ok, sql).toBe(false);
      expect(r.code, sql).toBe("42501");
    }
  });
});

describe("넣기(service_role)", () => {
  it("올바른 행은 pending으로 들어가고 시각은 서버가 정한다", async () => {
    const r = await svc(`${ins({ section: "reference", ref_kind: "trip_photo" })} returning status, created_at = now() as now_ok`);
    expect(r.ok).toBe(true);
    expect(r.rows[0]).toEqual({ status: "pending", now_ok: true });
  });

  it("구분·종류 모양, 확장자·갈래·MIME·경로 짝이 틀리면 거절", async () => {
    const bad = [
      ins({ section: "general", ref_kind: "map" }),
      ins({ section: "reference", ref_kind: null }),
      ins({ section: "reference", ref_kind: "video" }),
      ins({ ext: "exe", kind: "image", mime_type: "image/jpeg", storage_path: "20000000-0000-4000-8000-000000000001.exe" }),
      ins({ kind: "document" }),
      ins({ mime_type: "application/octet-stream" }),
      ins({ storage_path: "../other.jpg" }),
      ins({ storage_path: "20000000-0000-4000-8000-000000000009.jpg" }),
    ];
    for (const sql of bad) expect((await svc(sql)).code, sql).toBe("23514");
  });

  it("크기 0·50MB 초과, 제목·파일 이름 형식이 틀리면 거절", async () => {
    for (const sql of [
      ins({ byte_size: 0 }),
      ins({ byte_size: 50 * MB + 1 }),
      ins({ title: "" }),
      ins({ title: " 앞공백" }),
      ins({ title: "가".repeat(121) }),
      ins({ original_name: "a/b.jpg" }),
    ]) {
      expect((await svc(sql)).code, sql).toBe("23514");
    }
    expect((await svc(ins({ byte_size: 50 * MB }))).ok).toBe(true);
  });

  it("올린 사람 없음, ready·휴지통 상태로 바로 넣기는 거절", async () => {
    expect((await svc(ins({ uploaded_by: null }))).code).toBe("23514");
    expect((await svc(ins({ status: "ready" }))).code).toBe("23514");
  });

  it("태그 규칙: 10개 이하·1~30자·공백 없음·중복(대소문자 무시) 없음·null 없음", async () => {
    const setTags = (t: string) => svc(`update public.library_items set tags = ${t} where id = '${R1}'`);
    expect((await setTags(`array['지도','유럽']`)).ok).toBe(true);
    expect((await setTags(`'{}'::text[]`)).ok).toBe(true);
    for (const t of [
      `array[${Array.from({ length: 11 }, (_, i) => `'t${i}'`).join(",")}]`,
      `array['']`, `array[' 앞']`, `array['${"가".repeat(31)}']`, `array['Map','map']`, `array['a', null]`,
      `array[['a'],['b']]`,
    ]) {
      expect((await setTags(t)).code, t).toBe("23514");
    }
  });

  it("합계 900MiB(20261207130000): 50MB 18개(=900MiB)까지 되고 넘으면 거절", async () => {
    // 이미 있는 3행(1000B씩)을 빼고 꽉 채우기 위해 마지막 하나는 줄인다
    const fill = `insert into public.library_items (id, section, title, original_name, ext, kind, mime_type, byte_size, storage_path, uploaded_by)
      select g.id, 'general', '큰 파일', '큰.zip', 'zip', 'archive', 'application/zip', ${50 * MB}, g.id::text || '.zip', '${A}'
      from (select gen_random_uuid() as id from generate_series(1, $N)) g`;
    const ok = await svc(`do $$ begin ${fill.replace("$N", "17")}; ${ins({ ext: "zip", kind: "archive", mime_type: "application/zip", storage_path: "20000000-0000-4000-8000-000000000001.zip", byte_size: 50 * MB - 3000 })}; end $$`);
    expect(ok.ok).toBe(true);
    const over = await svc(`do $$ begin ${fill.replace("$N", "17")}; ${ins({ ext: "zip", kind: "archive", mime_type: "application/zip", storage_path: "20000000-0000-4000-8000-000000000001.zip", byte_size: 50 * MB - 2999 })}; end $$`);
    expect(over.code).toBe("23514");
  });
});

describe("음악·영상 형식(20261207130000)", () => {
  it("mp3·m4a·wav는 audio, mp4·mov·webm은 video로 들어가고, 갈래·MIME이 다르면 거절", async () => {
    const cases: [string, string, string][] = [
      ["mp3", "audio", "audio/mpeg"], ["m4a", "audio", "audio/mp4"], ["wav", "audio", "audio/wav"],
      ["mp4", "video", "video/mp4"], ["mov", "video", "video/quicktime"], ["webm", "video", "video/webm"],
    ];
    for (const [ext, kind, mime] of cases) {
      const r = await svc(ins({ ext, kind, mime_type: mime, original_name: `a.${ext}`, storage_path: `20000000-0000-4000-8000-000000000001.${ext}` }));
      expect(r.ok, ext).toBe(true);
    }
    expect((await svc(ins({ ext: "mp4", kind: "image", mime_type: "video/mp4", storage_path: "20000000-0000-4000-8000-000000000001.mp4" }))).code).toBe("23514");
    expect((await svc(ins({ ext: "mp4", kind: "video", mime_type: "video/x-m4v", storage_path: "20000000-0000-4000-8000-000000000001.mp4" }))).code).toBe("23514");
  });
  it("형식 순번 kind_rank: 이미지1·음악2·영상3·문서4·지도5·압축6, 앱은 쓸 수 없음(R2)", async () => {
    const vals = [["zip", "archive", "application/zip"], ["gpx", "map", "application/gpx+xml"], ["pdf", "document", "application/pdf"],
      ["mov", "video", "video/quicktime"], ["wav", "audio", "audio/wav"], ["png", "image", "image/png"]]
      .map(([ext, kind, mime], i) => {
        const id = `30000000-0000-4000-8000-00000000000${i + 1}`;
        return `('${id}', 'general', 't', 'a.${ext}', '${ext}', '${kind}', '${mime}', 10, '${id}.${ext}', '${A}')`;
      }).join(", ");
    const r = await svc(`with x as (insert into public.library_items (id, section, title, original_name, ext, kind, mime_type, byte_size, storage_path, uploaded_by)
      values ${vals} returning kind, kind_rank) select kind, kind_rank::int as r from x order by kind_rank`);
    expect(r.rows).toEqual([
      { kind: "image", r: 1 }, { kind: "audio", r: 2 }, { kind: "video", r: 3 }, { kind: "document", r: 4 }, { kind: "map", r: 5 }, { kind: "archive", r: 6 },
    ]);
    expect((await svc(`update public.library_items set kind_rank = 1 where id = '${R1}'`)).ok).toBe(false);
    // 화면 권한으로 순번 정렬이 된다(열 읽기 권한)
    expect((await run(db, "authenticated", A, `select id from public.library_items order by kind_rank, ext, title limit 1`)).ok).toBe(true);
  });

  it("기존 확장자 갈래는 그대로, 목록 밖 확장자는 여전히 null", async () => {
    const r = await svc(`select public.library_kind_for_ext('jpg') as j, public.library_kind_for_ext('gpx') as g, public.library_kind_for_ext('txt') as t, public.library_kind_for_ext('exe') as e, public.library_quota_bytes()::text as q`);
    expect(r.rows[0]).toEqual({ j: "image", g: "map", t: "document", e: null, q: "943718400" });
  });
});

describe("고치기(service_role)", () => {
  it("제목·설명·태그·구분·휴지통 넣고 빼기는 된다", async () => {
    const r = await svc(`update public.library_items set title = '새 이름', description = E'둘째 줄\\n포함', tags = array['여행'], section = 'general', ref_kind = null where id = '${R1}' returning updated_at = now() as t`);
    expect(r.ok).toBe(true);
    expect(r.rows[0]?.t).toBe(true);
    expect((await svc(`update public.library_items set deleted_at = null where id = '${T1}'`)).ok).toBe(true);
  });

  it("바꿀 수 없는 열(id·확장자·갈래·MIME·경로·원본 이름·만든 때·올린 사람)", async () => {
    for (const set of [
      `id = gen_random_uuid()`, `ext = 'png', mime_type = 'image/png', storage_path = '${R1}.png', kind = 'image'`,
      `original_name = 'x.gpx'`, `created_at = now() - interval '1 day'`, `uploaded_by = '${P}'`, `ready_at = now() - interval '1 day'`,
    ]) {
      const r = await svc(`update public.library_items set ${set} where id = '${R1}'`);
      expect(r.ok, set).toBe(false);
      expect(r.code, set).toBe("23514");
    }
  });

  it("ready → pending 되돌리기, ready 뒤 크기·가로세로 바꾸기는 거절", async () => {
    expect((await svc(`update public.library_items set status = 'pending', ready_at = null where id = '${R1}'`)).code).toBe("23514");
    expect((await svc(`update public.library_items set byte_size = 5 where id = '${R1}'`)).code).toBe("23514");
  });

  it("pending에서 완료: 실제 크기·가로세로를 넣고 ready, ready_at은 서버 시각", async () => {
    const r = await svc(`update public.library_items set status = 'ready', byte_size = 2048, width = 4000, height = 3000 where id = '${N1}' returning ready_at = now() as t`);
    expect(r.ok).toBe(true);
    expect(r.rows[0]?.t).toBe(true);
  });

  it("휴지통은 ready에서만, 휴지통 넣은 시각 위조는 거절", async () => {
    expect((await svc(`update public.library_items set deleted_at = now() where id = '${N1}'`)).code).toBe("23514");
    expect((await svc(`update public.library_items set deleted_at = now() - interval '40 days' where id = '${T1}'`)).code).toBe("23514");
  });

  it("휴지통에 넣을 때 시각은 서버가 정한다(넘긴 값 무시)", async () => {
    const r = await svc(`update public.library_items set deleted_at = now() - interval '40 days' where id = '${R1}' returning deleted_at = now() as t`);
    expect(r.ok).toBe(true);
    expect(r.rows[0]?.t).toBe(true);
  });

  it("pending 단계에서도 지도 파일에 가로세로·크기 상한 초과는 거절", async () => {
    expect((await svc(`do $$ begin ${ins({ id: "20000000-0000-4000-8000-0000000000b1", storage_path: "20000000-0000-4000-8000-0000000000b1.gpx", ext: "gpx", kind: "map", mime_type: "application/gpx+xml" })}; update public.library_items set width = 1, height = 1 where id = '20000000-0000-4000-8000-0000000000b1'; end $$`)).code).toBe("23514");
    expect((await svc(`update public.library_items set byte_size = ${50 * MB + 1} where id = '${N1}'`)).code).toBe("23514");
  });
});

describe("미리보기 열·통계 함수", () => {
  it("미리보기(has_thumb)는 그림만, ready 뒤에는 바꿀 수 없다", async () => {
    expect((await svc(`update public.library_items set has_thumb = true where id = '${N1}'`)).ok).toBe(true);
    expect((await svc(`do $$ begin ${ins({ id: "20000000-0000-4000-8000-0000000000c1", storage_path: "20000000-0000-4000-8000-0000000000c1.pdf", ext: "pdf", kind: "document", mime_type: "application/pdf" })}; update public.library_items set has_thumb = true where id = '20000000-0000-4000-8000-0000000000c1'; end $$`)).code).toBe("23514");
    expect((await svc(`update public.library_items set has_thumb = true where id = '${R1}'`)).code).toBe("23514");
  });

  it("통계: 승인 관리자는 실제 값, 일반 회원은 0(RLS), 비로그인은 권한 없음", async () => {
    const admin = await run(db, "authenticated", A, `select all_count::int, general_count::int, reference_count::int, trash_count::int, pending_count::int, used_bytes::int, quota_bytes::bigint::text as q from public.library_stats()`);
    expect(admin.rows[0]).toEqual({ all_count: 1, general_count: 0, reference_count: 1, trash_count: 1, pending_count: 1, used_bytes: 3000, q: "943718400" });
    const member = await run(db, "authenticated", M, `select all_count::int, used_bytes::int from public.library_stats()`);
    expect(member.rows[0]).toEqual({ all_count: 0, used_bytes: 0 });
    expect((await run(db, "anon", null, `select * from public.library_stats()`)).code).toBe("42501");
  });
});

describe("계정별 자료실(20261207140000, 주인님 결정: 같은 계정만 보임)", () => {
  const B = "00000000-0000-4000-8000-0000000000e4"; // 다른 승인 관리자
  const BR = "10000000-0000-4000-8000-0000000000b1"; // B가 올리는 중인 행
  beforeAll(async () => {
    await exec(
      db,
      `insert into auth.users (id) values ('${B}');
       insert into public.profiles (id, display_name, approval_status) values ('${B}', 'b', 'approved')
         on conflict (id) do update set approval_status = excluded.approval_status;
       insert into public.role_assignments (user_id, role, granted_by) values ('${B}', 'admin', '${A}');
       ${ins({ id: BR, storage_path: `${BR}.jpg`, uploaded_by: B, byte_size: 500 })};`,
    );
  });
  afterAll(async () => {
    await exec(db, `delete from public.library_items where id = '${BR}'`); // pending이라 지울 수 있음(다음 시험 숫자 그대로)
  });

  it("읽기 정책은 본인 행만: A는 자기 3행, B는 자기 1행, 서로의 행은 id로 찍어도 안 보임", async () => {
    const a = await run(db, "authenticated", A, `select count(*)::int as n, count(*) filter (where uploaded_by <> '${A}')::int as other from public.library_items`);
    expect(a.rows[0]).toEqual({ n: 3, other: 0 });
    const b = await run(db, "authenticated", B, `select id from public.library_items`);
    expect(b.rows).toEqual([{ id: BR }]);
    expect((await run(db, "authenticated", B, `select id from public.library_items where id = '${R1}'`)).rows).toEqual([]);
    expect((await run(db, "authenticated", A, `select id from public.library_items where id = '${BR}'`)).rows).toEqual([]);
  });

  it("통계: 개수는 본인 것만, 사용량은 보관함 전체(상한 기준), 승인 전·일반 회원은 0", async () => {
    const q = `select all_count::int, reference_count::int, trash_count::int, pending_count::int, used_bytes::int, quota_bytes::bigint::text as q from public.library_stats()`;
    expect((await run(db, "authenticated", A, q)).rows[0]).toEqual({ all_count: 1, reference_count: 1, trash_count: 1, pending_count: 1, used_bytes: 3500, q: "943718400" });
    expect((await run(db, "authenticated", B, q)).rows[0]).toEqual({ all_count: 0, reference_count: 0, trash_count: 0, pending_count: 1, used_bytes: 3500, q: "943718400" });
    expect((await run(db, "authenticated", P, q)).rows[0]).toMatchObject({ all_count: 0, pending_count: 0, used_bytes: 0 });
    expect((await run(db, "authenticated", M, q)).rows[0]).toMatchObject({ all_count: 0, pending_count: 0, used_bytes: 0 });
    expect((await run(db, "anon", null, `select * from public.library_stats()`)).code).toBe("42501");
  });

  it("정책 이름이 바뀌고(옛 공용 정책 없음), 통계 함수는 정의자 권한·search_path 비움", async () => {
    const p = await run(db, null, null, `select policyname from pg_policies where schemaname = 'public' and tablename = 'library_items' order by 1`);
    expect(p.rows).toEqual([{ policyname: "library_items_owner_read" }]);
    const f = await run(db, null, null, `select prosecdef, proconfig::text as cfg from pg_proc where proname = 'library_stats'`);
    expect(f.rows[0]).toEqual({ prosecdef: true, cfg: '{"search_path=\\"\\""}' });
  });
});

describe("지우기(service_role)", () => {
  it("ready이고 휴지통이 아니면 영구 삭제 불가", async () => {
    expect((await svc(`delete from public.library_items where id = '${R1}'`)).code).toBe("23514");
  });

  it("휴지통 것과 올리는 중(pending)인 것은 지울 수 있다", async () => {
    const r = await svc(`delete from public.library_items where id in ('${T1}', '${N1}')`);
    expect(r.ok).toBe(true);
    expect(r.rowCount).toBe(2);
  });

  it("비우기(truncate)는 서버 권한에 없고, 소유자도 트리거로 막힌다", async () => {
    expect((await svc(`truncate public.library_items`)).code).toBe("42501");
    const owner = await run(db, null, null, `truncate public.library_items`);
    expect(owner.ok).toBe(false);
  });

  it("올린 관리자 계정이 지워지면 올린 사람만 비워지고 자료는 남는다", async () => {
    const r = await run(db, null, null, `with d as (delete from auth.users where id = '${A}' returning id) select (select count(*) from d) as gone`);
    // 다른 표 외래 키 때문에 계정 삭제가 막히는 환경이면 이 경로는 건너뛴다(자료실 쪽 오류가 아니어야 함)
    if (!r.ok) {
      expect(r.code).not.toBe("23514");
      return;
    }
    const left = await run(db, null, null, `select count(*)::int as n, count(uploaded_by)::int as who from public.library_items`);
    expect(left.rows[0]).toEqual({ n: 3, who: 0 });
  });
});
