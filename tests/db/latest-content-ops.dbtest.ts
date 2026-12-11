/**
 * 최신콘텐츠 운영 SQL(Claude-back, 2026-12-11, R4 2026-12-12). supabase/operations/latest-content의 PRECHECK·APPLY·POSTCHECK·ROLLBACK을
 * 네 migration(쓰레드 시각·공개 후보·노출 중지·홈 단추 글자 칸)이 없는 운영 상태에 넣고 되돌린다. 구조는 이름순 DB와 같고, 되돌린 뒤에는 적용 전과 같으며 키트 글은 그대로다.
 */
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { emptyDb, migrationFiles, type Db } from "./harness.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
type J = Record<string, unknown>;
const MIG_A = "20261211190000_threads_posts_published_at.sql";
const MIG_B = "20261211190100_latest_content_candidates.sql";
const MIG_C = "20261212100000_latest_content_visibility.sql";
const MIG_D = "20261212100100_home_content_cta_label.sql";
const MIGS = [MIG_A, MIG_B, MIG_C, MIG_D];
const migsText = () => MIGS.map((m) => rd(`supabase/migrations/${m}`)).join("");
const rd = (p: string) => readFileSync(join(ROOT, p), "utf8");
const ops = (f: string) => rd(`supabase/operations/latest-content/${f}`);
const ADMIN = "00000000-0000-4000-8000-00000000d0a1";

async function db(skip: string[]): Promise<Db> {
  const d = await emptyDb();
  await d.exec(rd("tests/db/supabase-stub.sql"));
  await d.exec(rd("tests/db/storage-real-standin.sql"));
  for (const f of migrationFiles()) if (!skip.includes(basename(f))) await d.exec(readFileSync(f, "utf8"));
  await d.exec(rd("supabase/operations/publish-hub-images/APPLY.sql"));
  await d.exec(`insert into auth.users (id, email_confirmed_at) values ('${ADMIN}', now());
    update public.profiles set approval_status = 'approved' where id = '${ADMIN}';
    insert into public.role_assignments (user_id, role) values ('${ADMIN}', 'admin');
    insert into public.threads_posts (id, user_id, content, status) values
      ('30000000-0000-4000-8000-000000000001', '${ADMIN}', '초안 글', 'draft'),
      ('30000000-0000-4000-8000-000000000002', '${ADMIN}', '실패 글', 'failed');`);
  return d;
}
const mainDb = () => db(MIGS);

const SNAP = `
select 'fn ' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') ' || md5(replace(p.prosrc, chr(13), '')) || ' ' || p.prosecdef s
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')
union all select 'fpriv ' || n.nspname || '.' || p.proname || ':' || r.rolname || ' ' || has_function_privilege(r.oid, p.oid, 'EXECUTE')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join pg_roles r where n.nspname in ('public', 'private') and r.rolname in ('anon', 'authenticated', 'service_role')
union all select 'col ' || c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
  from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'private') and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
union all select 'tpriv ' || n.nspname || '.' || c.relname || ':' || r.rolname || ' ' || has_table_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join pg_roles r
  where n.nspname = 'private' and c.relkind = 'r' and r.rolname in ('anon', 'authenticated', 'service_role')
union all select 'trg ' || r.relname || '.' || t.tgname || ' ' || pg_get_triggerdef(t.oid)
  from pg_trigger t join pg_class r on r.oid = t.tgrelid join pg_namespace n on n.oid = r.relnamespace where n.nspname in ('public', 'private') and not t.tgisinternal
order by 1`;
const snap = async (d: Db) => (await d.query(SNAP)).rows.map((r) => (r as J).s).join("\n");
const DATA = `select id || ' ' || status || ' ' || content || ' ' || coalesce(threads_permalink, '-') s from public.threads_posts
  union all select 'home ' || version || ' ' || md5(content::text) from private.home_content order by 1`;
const data = async (d: Db) => (await d.query(DATA)).rows.map((r) => (r as J).s).join("\n");
const lastRow = async (d: Db, sql: string) => {
  const r = (await d.exec(sql)) as { rows: J[] }[];
  return r[r.length - 1]!.rows[0]!;
};
const fails = async (d: Db, sql: string) => {
  try {
    await d.exec(sql);
    return null;
  } catch (e) {
    await d.exec("rollback").catch(() => undefined);
    return String((e as Error).message);
  }
};

describe("최신콘텐츠 운영 SQL", () => {
  it("APPLY 가운데 = 네 migration 바이트, CR 0", () => {
    const apply = ops("APPLY.sql");
    const mid = apply.slice(apply.indexOf("$guard$;\n") + 9, apply.lastIndexOf("commit;\n"));
    expect(mid).toBe(migsText());
    for (const f of ["README.md", "PRECHECK.sql", "APPLY.sql", "POSTCHECK.sql", "ROLLBACK.sql"]) expect(ops(f).includes("\r"), f).toBe(false);
  });

  it("before → APPLY → POSTCHECK ok → 다시 APPLY 멈춤 → 이름순 DB와 같음 → 트리거 동작 → ROLLBACK → 적용 전과 같음 → 다시 ROLLBACK 멈춤 → 다시 APPLY", async () => {
    const full = await db([]);
    const want = await snap(full);
    await full.close();

    const d = await mainDb();
    const before = await snap(d);
    const beforeData = await data(d);
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", prerequisites_ok: true, ok_to_apply: true });

    await d.exec(ops("APPLY.sql"));
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toMatchObject({ ok: true });
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "after", ok_to_apply: false });
    expect(await fails(d, ops("APPLY.sql"))).toContain("이미 일부 또는 전부");
    expect(await snap(d)).toBe(want);

    await d.exec(`update public.threads_posts set status = 'published', threads_post_id = 'X', threads_permalink = 'https://www.threads.net/@w/post/X'
      where id = '30000000-0000-4000-8000-000000000001'`);
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toMatchObject({ ok: true, threads_times_lost_on_rollback: 1 });

    await d.exec(ops("ROLLBACK.sql"));
    expect(await snap(d)).toBe(before);
    expect(await data(d)).toBe(beforeData.replace("초안 글 -", "초안 글 https://www.threads.net/@w/post/X").replace(" draft ", " published "));
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("적용 상태가 아닙니다");

    await d.exec(ops("APPLY.sql"));
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toMatchObject({ ok: true, threads_times_lost_on_rollback: 0 });
    await d.close();
  });

  it("일부만 있음·다른 본문은 partial: APPLY·ROLLBACK 모두 멈춤", async () => {
    const d = await mainDb();
    await d.exec("alter table public.threads_posts add column published_at timestamptz");
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "partial", ok_to_apply: false });
    expect(await fails(d, ops("APPLY.sql"))).toContain("이미 일부 또는 전부");
    await d.exec("alter table public.threads_posts drop column published_at");

    await d.exec(ops("APPLY.sql"));
    await d.exec(`create or replace function public.latest_content_candidates(p_channel text, p_limit integer) returns jsonb
      language plpgsql stable security definer set search_path = '' as $$ begin return '[]'::jsonb; end; $$`);
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "partial" });
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toMatchObject({ ok: false });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("적용 상태가 아닙니다");
    await d.close();
  });

  it("트리거는 정의까지 본다: 이름·함수가 같아도 이벤트·범위·대상 함수가 다르면 partial(APPLY·ROLLBACK 멈춤, POSTCHECK false), 바른 정의면 after", async () => {
    const d = await mainDb();
    await d.exec(ops("APPLY.sql"));
    const T = "threads_posts_published_at_stamp";
    const FN = "public.threads_posts_published_at_stamp()";
    const recreate = (def: string) => d.exec(`drop trigger ${T} on public.threads_posts; create trigger ${T} ${def}`);
    await d.exec(`create function private.threads_posts_published_at_stamp() returns trigger language plpgsql set search_path = '' as $$ begin return new; end; $$`);
    const bad: Array<[string, string]> = [
      ["INSERT 전용", `before insert on public.threads_posts for each row execute function ${FN}`],
      ["UPDATE OF 열 제한", `before insert or update of status on public.threads_posts for each row execute function ${FN}`],
      ["WHEN 절", `before insert or update on public.threads_posts for each row when (new.status is not null) execute function ${FN}`],
      ["AFTER", `after insert or update on public.threads_posts for each row execute function ${FN}`],
      ["문장 단위", `before insert or update on public.threads_posts for each statement execute function ${FN}`],
      ["다른 스키마 같은 이름 함수", `before insert or update on public.threads_posts for each row execute function private.threads_posts_published_at_stamp()`],
      ["DELETE 추가", `before insert or update or delete on public.threads_posts for each row execute function ${FN}`],
    ];
    for (const [name, def] of bad) {
      await recreate(def);
      expect(await lastRow(d, ops("PRECHECK.sql")), name).toMatchObject({ state: "partial", ok_to_apply: false });
      expect(await lastRow(d, ops("POSTCHECK.sql")), name).toMatchObject({ ok: false });
      expect(await fails(d, ops("ROLLBACK.sql")), name).toContain("적용 상태가 아닙니다");
      expect(await fails(d, ops("APPLY.sql")), name).toContain("이미 일부 또는 전부");
    }
    // INSERT 전용이면 실제 발행 갱신에서 시각이 비는 것(점검이 막아야 하는 이유)
    await recreate(bad[0]![1]);
    await d.exec(`update public.threads_posts set status = 'published', threads_post_id = 'Y', threads_permalink = 'https://www.threads.net/@w/post/Y'
      where id = '30000000-0000-4000-8000-000000000001'`);
    expect(((await d.query(`select published_at from public.threads_posts where id = '30000000-0000-4000-8000-000000000001'`)).rows[0] as J).published_at).toBeNull();
    // 바른 정의로 돌리면 after·ok
    await recreate(`before insert or update on public.threads_posts for each row execute function ${FN}`);
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "after" });
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toMatchObject({ ok: true });
    await d.close();
  });

  it("권한이 틀리면 POSTCHECK ok=false", async () => {
    const d = await mainDb();
    await d.exec(ops("APPLY.sql"));
    await d.exec("grant execute on function public.latest_content_candidates(text, integer) to anon");
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toMatchObject({ ok: false });
    await d.exec("revoke execute on function public.latest_content_candidates(text, integer) from anon");
    await d.exec("alter table public.threads_posts disable trigger threads_posts_published_at_stamp");
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toMatchObject({ ok: false });
    await d.close();
  });

  it("앞 묶음 없으면 APPLY 멈춤", async () => {
    const d = await mainDb();
    await d.exec("drop function public.publish_hub_html_to_text(text) cascade");
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", prerequisites_ok: false, ok_to_apply: false });
    expect(await fails(d, ops("APPLY.sql"))).toContain("앞 묶음");
    await d.close();
  });

  it("commit 직전 실패를 끼우면 전부 취소(before 그대로)", async () => {
    const d = await mainDb();
    const before = await snap(d);
    const apply = ops("APPLY.sql");
    const broken = apply.slice(0, apply.lastIndexOf("commit;\n")) + "select 1 / 0;\ncommit;\n";
    expect(await fails(d, broken)).toContain("division by zero");
    expect(await snap(d)).toBe(before);
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before" });
    await d.close();
  });

  it("CRLF로 저장된 운영 함수 본문도 after", async () => {
    const d = await mainDb();
    const crlf = migsText().replace(/\n/g, "\r\n");
    await d.exec(crlf);
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "after" });
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toMatchObject({ ok: true });
    await d.close();
  });

  // ---- R4(노출 중지 표·감사·관리자 함수·홈 검사 함수) ----
  const homeOldDef = () => {
    const src = rd("supabase/migrations/20261211160000_home_content.sql");
    const i = src.indexOf("create or replace function private.home_content_check(p jsonb)");
    return src.slice(i, src.indexOf("end $$;", i) + "end $$;".length);
  };

  it("R4 partial: 홈 검사 함수만 새 본문·노출 중지 표 칸·감사 트리거·홈 검사 함수가 다르면 멈춤, 바로잡으면 after", async () => {
    const d = await mainDb();
    // 홈 검사 함수만 먼저 들어가 있으면 before가 아니다
    await d.exec(rd(`supabase/migrations/${MIG_D}`));
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "partial", ok_to_apply: false });
    expect(await fails(d, ops("APPLY.sql"))).toContain("홈 검사 함수가 옛 본문이 아닙니다");
    await d.exec(homeOldDef());
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true });

    await d.exec(ops("APPLY.sql"));
    const broken: Array<[string, string, string]> = [
      ["노출 중지 표 칸 더함", "alter table private.latest_content_hidden add column note text", "alter table private.latest_content_hidden drop column note"],
      ["감사 truncate 트리거 없음", "drop trigger latest_content_events_no_truncate on private.latest_content_visibility_events",
        "create trigger latest_content_events_no_truncate before truncate on private.latest_content_visibility_events for each statement execute function private.latest_content_events_guard()"],
      ["감사 트리거 UPDATE만", "drop trigger latest_content_events_append_only on private.latest_content_visibility_events; create trigger latest_content_events_append_only before update on private.latest_content_visibility_events for each row execute function private.latest_content_events_guard()",
        "drop trigger latest_content_events_append_only on private.latest_content_visibility_events; create trigger latest_content_events_append_only before update or delete on private.latest_content_visibility_events for each row execute function private.latest_content_events_guard()"],
      ["홈 검사 함수 옛 본문", homeOldDef(), rd(`supabase/migrations/${MIG_D}`)],
      ["중지 판정 함수 다른 본문", "create or replace function private.latest_content_is_hidden(p_channel text, p_source text, p_ref text, p_url text) returns boolean language sql stable security definer set search_path = '' as $$ select false; $$",
        rd(`supabase/migrations/${MIG_C}`).slice(rd(`supabase/migrations/${MIG_C}`).indexOf("create or replace function private.latest_content_is_hidden("), rd(`supabase/migrations/${MIG_C}`).indexOf("create or replace function private.latest_content_assert_admin("))],
    ];
    for (const [name, breakSql, fixSql] of broken) {
      await d.exec(breakSql);
      expect(await lastRow(d, ops("PRECHECK.sql")), name).toMatchObject({ state: "partial" });
      expect(await lastRow(d, ops("POSTCHECK.sql")), name).toMatchObject({ ok: false });
      expect(await fails(d, ops("ROLLBACK.sql")), name).toContain("적용 상태가 아닙니다");
      await d.exec(fixSql);
      expect(await lastRow(d, ops("PRECHECK.sql")), name).toMatchObject({ state: "after" });
      expect(await lastRow(d, ops("POSTCHECK.sql")), name).toMatchObject({ ok: true });
    }
    await d.close();
  });

  it("R4 ROLLBACK: 사라질 중지 기록 수를 알리고, 저장된 홈 내용에 ctaLabel이 있으면 멈춘다(빼면 진행·홈 검사 함수 옛 본문)", async () => {
    const d = await mainDb();
    await d.exec(ops("APPLY.sql"));
    await d.exec(`insert into private.latest_content_hidden (channel, source, ref, url, hidden_by) values ('threads', 'kit', 'x', 'https://www.threads.net/@w/post/Z', '${ADMIN}')`);
    await d.exec(`update private.home_content set content = jsonb_set(content, '{hero,ctaLabel}', '"최신 글 보기"'), version = version + 1`);
    expect(await lastRow(d, ops("POSTCHECK.sql"))).toMatchObject({ ok: true, hidden_rows_lost_on_rollback: 1, home_has_cta_label: true });
    expect(await fails(d, ops("ROLLBACK.sql"))).toContain("ctaLabel");
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "after" });

    await d.exec(`update private.home_content set content = content #- '{hero,ctaLabel}', version = version + 1`);
    await d.exec(ops("ROLLBACK.sql"));
    expect(await lastRow(d, ops("PRECHECK.sql"))).toMatchObject({ state: "before", ok_to_apply: true });
    // 옛 검사 함수가 다시 ctaLabel을 막는다
    expect(await fails(d, `update private.home_content set content = jsonb_set(content, '{hero,ctaLabel}', '"보기"'), version = version + 1`)).toContain("home_content");
    await d.close();
  });

  it("R4 권한·표 접근·RLS·감사 트리거가 틀리면 POSTCHECK ok=false", async () => {
    const d = await mainDb();
    await d.exec(ops("APPLY.sql"));
    const cases: Array<[string, string, string]> = [
      ["관리자 목록 anon 실행", "grant execute on function public.latest_content_admin_list(text, text, integer) to anon", "revoke execute on function public.latest_content_admin_list(text, text, integer) from anon"],
      ["노출 변경 service_role 실행", "grant execute on function public.latest_content_admin_set_hidden(text, text, text, boolean) to service_role", "revoke execute on function public.latest_content_admin_set_hidden(text, text, text, boolean) from service_role"],
      ["보조 함수 authenticated 실행", "grant execute on function private.latest_content_rows(text, text, integer, integer, text, text) to authenticated", "revoke execute on function private.latest_content_rows(text, text, integer, integer, text, text) from authenticated"],
      ["중지 표 읽기 허용", "grant select on private.latest_content_hidden to authenticated", "revoke select on private.latest_content_hidden from authenticated"],
      ["감사 표 RLS 끔", "alter table private.latest_content_visibility_events disable row level security", "alter table private.latest_content_visibility_events enable row level security"],
      ["감사 트리거 꺼짐", "alter table private.latest_content_visibility_events disable trigger latest_content_events_append_only", "alter table private.latest_content_visibility_events enable trigger latest_content_events_append_only"],
    ];
    for (const [name, bad, fix] of cases) {
      await d.exec(bad);
      expect(await lastRow(d, ops("POSTCHECK.sql")), name).toMatchObject({ ok: false });
      await d.exec(fix);
      expect(await lastRow(d, ops("POSTCHECK.sql")), name).toMatchObject({ ok: true });
    }
    await d.close();
  });
});
