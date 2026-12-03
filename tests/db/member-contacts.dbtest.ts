/**
 * 내 정보 이름·휴대폰(20261203040000). 본인만 읽고 쓰기, 표 직접 접근 차단, 관리자도 남의 행 못 읽음, 빈 값은 지움.
 */
import { parseFullName } from "@/server/member-profile/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";

let db: Db;
const A = "00000000-0000-4000-8000-0000000000c1";
const B = "00000000-0000-4000-8000-0000000000c2";
const ADM = "00000000-0000-4000-8000-0000000000c3";

beforeAll(async () => {
  db = await freshDb();
  await exec(
    db,
    `insert into auth.users (id) values ('${A}'), ('${B}'), ('${ADM}');
     insert into public.profiles (id, display_name, approval_status) values ('${A}', null, 'pending'), ('${B}', null, 'approved'), ('${ADM}', 'adm', 'approved')
       on conflict (id) do update set approval_status = excluded.approval_status;
     insert into public.role_assignments (user_id, role, granted_by) values ('${ADM}', 'admin', '${ADM}');`,
  );
});
afterAll(async () => {
  await db?.close?.();
});

const save = (name: string | null, phone: string | null) =>
  `select * from public.member_save_my_contact(${name === null ? "null" : `'${name}'`}, ${phone === null ? "null" : `'${phone}'`})`;
const read = "select * from public.member_read_my_contact()";

/** 본인 세션으로 실행하고 커밋한다(run은 매번 되돌리므로 저장이 남아야 하는 단계에 쓴다). */
async function asUser(sub: string, sql: string): Promise<{ ok: boolean; rows: Record<string, unknown>[]; code?: string }> {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [sub]);
    await db.exec("set local role authenticated");
    const res = await db.query(sql);
    await db.exec("commit");
    return { ok: true, rows: res.rows };
  } catch (e) {
    await db.exec("rollback");
    return { ok: false, rows: [], code: (e as { code?: string }).code };
  }
}


describe("내 정보 이름과 휴대폰", () => {
  it.each(["anon", "authenticated", "service_role"] as const)("%s는 표를 직접 읽거나 쓸 수 없다", async (role) => {
    expect((await run(db, role, A, "select * from public.member_contacts")).ok).toBe(false);
    expect((await run(db, role, A, `insert into public.member_contacts (user_id, phone) values ('${A}', '01012345678')`)).ok).toBe(false);
  });

  it("익명과 service_role은 함수를 부를 수 없다", async () => {
    for (const role of ["anon", "service_role"] as const) {
      expect((await run(db, role, A, read)).ok).toBe(false);
      expect((await run(db, role, A, save("이름", null))).ok).toBe(false);
    }
  });

  it("승인 대기 회원도 본인 것을 저장하고 읽는다. 하이픈 없는 숫자만 저장", async () => {
    const s = await asUser(A, save("  홍길동 ", "01012345678"));
    expect(s.ok).toBe(true);
    expect(s.rows[0]).toMatchObject({ full_name: "홍길동", phone: "01012345678" });
    const r = await run(db, "authenticated", A, read);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ full_name: "홍길동", phone: "01012345678" });
  });

  it("다른 회원과 관리자는 남의 값을 읽지 못한다(자기 것만 0행)", async () => {
    expect(((await db.query(`select count(*)::int as n from public.member_contacts where user_id = '${A}'`)).rows[0] as { n: number }).n).toBe(1); // A의 행이 실제로 있는 상태에서
    expect((await run(db, "authenticated", B, read)).rows).toHaveLength(0);
    expect((await run(db, "authenticated", ADM, read)).rows).toHaveLength(0);
    const all = await run(db, "authenticated", ADM, "select * from public.profiles");
    expect(JSON.stringify(all.rows)).not.toContain("01012345678");
  });

  it("번호만 비우면 번호를 지우고, 둘 다 비우면 행을 지운다", async () => {
    const s = await asUser(A, save("홍길동", ""));
    expect(s.rows[0]).toMatchObject({ full_name: "홍길동", phone: null });
    const e = await asUser(A, save(" ", null));
    expect(e.ok).toBe(true);
    expect(e.rows).toHaveLength(0);
    expect((await run(db, "authenticated", A, read)).rows).toHaveLength(0);
  });

  it.each([
    ["하이픈 섞인 번호", "홍", "010-1234-5678"],
    ["유선 번호", "홍", "0212345678"],
    ["짧은 번호", "홍", "0101234"],
    ["41자 이름", "가".repeat(41), null],
    ["제어 문자 이름", "a\tb", null],
  ])("%s는 거절(22023)", async (_n, name, phone) => {
    const r = await run(db, "authenticated", B, save(name, phone));
    expect(r).toMatchObject({ ok: false, code: "22023" });
    expect((await run(db, "authenticated", B, read)).rows).toHaveLength(0);
  });

  it("로그인 없이(sub 없음) authenticated로 부르면 42501", async () => {
    expect(await run(db, "authenticated", null, read)).toMatchObject({ ok: false, code: "42501" });
  });

  it("계정이 지워지면 함께 지워진다", async () => {
    await asUser(B, save("지울 사람", "01099998888"));
    expect(((await db.query(`select count(*)::int as n from public.member_contacts where user_id = '${B}'`)).rows[0] as { n: number }).n).toBe(1);
    await exec(db, `delete from public.role_assignments where user_id = '${B}'; delete from public.profiles where id = '${B}'; delete from auth.users where id = '${B}'`);
    const left = await db.query(`select count(*)::int as n from public.member_contacts where user_id = '${B}'`);
    expect((left.rows[0] as { n: number }).n).toBe(0);
  });

  it("이름의 보이지 않는 글자(20261204000000): 지우고 저장, 남는 것이 없으면 지우기, 서버 판정과 같은 결과", async () => {
    const cases = [
      " \u00A0홍\u200B길\u00AD동\uFEFF ",
      "\u202E홍길동\u202C",
      "\u3000이\u2060름\u3000",
      "홍 길동",
      `${"가".repeat(40)}\u200B\u200B`,
      "홍\u3164길동",
      "\uD83D\uDC68\u200D\uD83D\uDC69",
      "\u200D홍길동\u200D",
    ];
    for (const raw of cases) {
      const s = await asUser(A, save(raw, null));
      expect(s.ok).toBe(true);
      const server = parseFullName(raw);
      expect(server.ok).toBe(true);
      expect(s.rows[0]?.full_name).toBe(server.ok ? server.value : "x");
      const stored = await db.query(`select full_name from public.member_contacts where user_id = '${A}'`);
      expect((stored.rows[0] as { full_name: string }).full_name).toBe(server.ok ? server.value : "x");
    }
    // 보이지 않는 글자만이면 이름 지우기, 번호도 없으면 행 삭제
    const gone = await asUser(A, save(" \u200B\u200C\u200D\uFEFF\u2060\u3000", null));
    expect(gone.ok).toBe(true);
    expect(parseFullName(" \u200B\u200C\u200D\uFEFF\u2060\u3000")).toEqual({ ok: true, value: null });
    const left = await db.query(`select count(*)::int as n from public.member_contacts where user_id = '${A}'`);
    expect((left.rows[0] as { n: number }).n).toBe(0);
    // 한글 채움 문자만이면 지우기(서버도 null)
    expect(parseFullName("\u3164\uFFA0")).toEqual({ ok: true, value: null });
    expect((await asUser(A, save("\u3164\uFFA0", null))).ok).toBe(true);
    expect(((await db.query(`select count(*)::int as n from public.member_contacts where user_id = '${A}'`)).rows[0] as { n: number }).n).toBe(0);
    // C1 제어 문자는 서버와 DB 모두 거절
    expect(parseFullName("a\u0085b").ok).toBe(false);
    expect((await asUser(A, save("a\u0085b", null))).ok).toBe(false);
    // 번호가 있으면 이름만 null로 남는다
    const kept = await asUser(A, save("\u200B", "01012345678"));
    expect(kept.rows[0]).toMatchObject({ full_name: null, phone: "01012345678" });
    expect((await asUser(A, save(null, null))).ok).toBe(true);
  });
});
