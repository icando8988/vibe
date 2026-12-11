/**
 * HOME-CONTENT r1 Front 연결 — 실제 pglite DB(20261211160000_home_content.sql)로 끝까지 잇는 시험.
 * 관리자 양식이 그리는 칸 → Backend 양식 해석·저장 실행(runHomeContentSave) → DB 저장 함수 → 공개 읽기(home_content_public)
 * → 공개 읽기 해석(loadHomeContent) → 홈 화면(ProjectHome) HTML.
 * 1 저장 직후 공개 홈 반영 2 날짜 미정은 저장 뒤에도 미정(다시 열면 체크·잠금) 3 기본값 채워 저장하면 기본 홈
 * 4 옛 version으로 저장하면 version_conflict(덮어쓰지 않음)
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exec, freshDb, run, type Db } from "./harness.mjs";
import { HOME_CONTENT_DEFAULTS } from "@/lib/content/home-content";
import {
  parseHomeContentAdminOverview, parseHomeContentForm, runHomeContentSave, type HomeContentAdminData, type HomeContentAdminDeps, type HomeContentRpcClient,
} from "@/server/home-content/admin-core";
import { loadHomeContent } from "@/server/public-feed/home-content-source-core";
import { HomeContentForm } from "@/app/admin/home-content/_view/home-content-form";
import { formValuesOf } from "@/app/admin/home-content/_view/home-content-labels";
import { ProjectHome } from "@/components/project-home";

const A = "00000000-0000-4000-8000-0000000082a1"; // 승인 관리자
const USERS = `insert into auth.users (id, email_confirmed_at) values ('${A}', now());
  update public.profiles set approval_status = 'approved' where id = '${A}';
  insert into public.role_assignments (user_id, role) values ('${A}', 'admin');`;

type J = Record<string, unknown>;
let db: Db;

async function asAdmin(sql: string, params: unknown[] = []): Promise<unknown> {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [A]);
    await db.exec("set local role authenticated");
    const r = await db.query(`select ${sql} r`, params);
    await db.exec("commit");
    return (r.rows[0] as J).r;
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
}

/** 로그인 관리자 client 대역: RPC 이름·인수를 실제 DB 함수 호출로 옮긴다(오류는 supabase-js처럼 error로). */
const adminClient: HomeContentRpcClient = {
  async rpc(fn, params) {
    try {
      if (fn === "home_content_admin_save") return { data: await asAdmin("public.home_content_admin_save($1::jsonb, $2, $3)", [JSON.stringify(params?.p_content), params?.p_expected_version, params?.p_reason]), error: null };
      if (fn === "home_content_admin_overview") return { data: await asAdmin("public.home_content_admin_overview()"), error: null };
      return { data: null, error: { message: "UNKNOWN_FN" } };
    } catch (e) {
      return { data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } };
    }
  },
};
const deps: HomeContentAdminDeps = { resolveAdmin: async () => ({ ok: true }), getClient: async () => adminClient };
const publicClient = () => ({
  rpc: async () => ({ data: (await run(db, "anon", null, "select public.home_content_public() s")).rows[0]?.s, error: null }),
});

const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** 브라우저가 보낼 값: 잠긴 칸·체크 상자 빼고 이름 있는 칸만. */
function submitted(html: string): Map<string, string> {
  const fd = new Map<string, string>();
  for (const m of html.matchAll(/<input ([^>]*?)\/?>/g)) {
    const a = m[1] ?? "";
    const name = /\bname="([^"]*)"/.exec(a)?.[1];
    if (!name || /\bdisabled=""/.test(a) || /type="checkbox"/.test(a)) continue;
    fd.set(name, unescape(/\bvalue="([^"]*)"/.exec(a)?.[1] ?? ""));
  }
  for (const m of html.matchAll(/<textarea ([^>]*)>([\s\S]*?)<\/textarea>/g)) {
    const name = /\bname="([^"]*)"/.exec(m[1] ?? "")?.[1];
    if (name) fd.set(name, unescape(m[2] ?? ""));
  }
  return fd;
}
const formOf = (d: HomeContentAdminData) => renderToStaticMarkup(createElement(HomeContentForm, { data: d, action: async (p) => p }));
const asForm = (m: Map<string, string>) => ({ get: (k: string) => m.get(k) ?? null });
async function adminData(): Promise<HomeContentAdminData> {
  const d = parseHomeContentAdminOverview(await asAdmin("public.home_content_admin_overview()"));
  if (!d) throw new Error("overview 모양 오류");
  return d;
}
const homeHtml = async () => renderToStaticMarkup(createElement(ProjectHome, { content: await loadHomeContent(publicClient) }));

beforeAll(async () => {
  db = await freshDb();
  await exec(db, USERS);
}, 120_000);
afterAll(async () => {
  await db?.close();
});

describe("관리자 양식 → DB 저장 → 공개 홈", () => {
  let staleForm: Map<string, string>;

  it("양식 값을 고쳐 저장하면 공개 홈 첫 화면·도전 수치가 바로 바뀐다", async () => {
    const d = await adminData();
    expect(d.version).toBe(1);
    const fd = submitted(formOf(d));
    staleForm = new Map(fd);
    fd.set("heroEyebrow", "Front_Saved");
    fd.set("departureDate", "2029-03-15");
    fd.set("trainingDays", "900");
    fd.set("reason", "프론트 연결 시험");
    const out = await runHomeContentSave(deps, parseHomeContentForm(asForm(fd)));
    expect(out).toEqual({ status: "ok", changed: true, version: 2 });
    const h = await homeHtml();
    expect(h).toContain('<p class="ds-hero-photo-kicker" lang="en">Front_Saved</p>');
    expect(h).toContain('<div><dt>부산항 출항 예정일</dt><dd><time dateTime="2029-03-15">2029년 3월 15일</time></dd></div>');
    expect(h).toContain('34,650<small aria-hidden="true">km</small>');
    expect(h).toContain("하루 38.5km × 900일");
  });

  it("옛 version으로 저장하면 version_conflict, 공개 홈은 그대로", async () => {
    staleForm.set("heroEyebrow", "Stale_Write");
    const out = await runHomeContentSave(deps, parseHomeContentForm(asForm(staleForm)));
    expect(out).toEqual({ status: "failed", notice: "version_conflict", fields: [] });
    expect(await homeHtml()).toContain(">Front_Saved</p>");
  });

  it("미정에 체크해 저장하면(날짜 칸 잠김 → 안 보냄) 공개 홈은 미정, 다시 열면 체크·잠금", async () => {
    const d = await adminData();
    const html = formOf(d);
    expect(html).toContain('<input type="checkbox" aria-controls="he-departureDate"/>'); // 날짜가 있으면 체크 없음
    const fd = submitted(html);
    fd.delete("departureDate"); // 미정 체크 = 잠긴 칸이라 브라우저가 보내지 않음(ego 동작 확인과 같은 모양)
    expect(await runHomeContentSave(deps, parseHomeContentForm(asForm(fd)))).toEqual({ status: "ok", changed: true, version: 3 });
    const h = await homeHtml();
    expect(h).toContain('<div><dt>부산항 출항 예정일</dt><dd><span class="ds-date-tbd">202X년 xx월 xx일</span><span class="ds-visually-hidden">(미정)</span></dd></div>');
    const again = formOf(await adminData());
    expect(again).toContain('<input type="checkbox" aria-controls="he-departureDate" checked=""/>');
    expect(again).toMatch(/<input id="he-departureDate" type="date" disabled=""/);
  });

  it("기본값을 채워 저장하면 공개 홈이 기본 홈과 같아진다", async () => {
    const d = await adminData();
    const filled = formOf({ ...d, content: d.defaults }); // '기본값 불러오기' 뒤 칸 값 = formValuesOf(defaults)
    expect(formValuesOf(d.defaults).heroEyebrow).toBe("Wonderful_Odyssey");
    const out = await runHomeContentSave(deps, parseHomeContentForm(asForm(submitted(filled))));
    expect(out).toEqual({ status: "ok", changed: true, version: 4 });
    expect(await loadHomeContent(publicClient)).toEqual(HOME_CONTENT_DEFAULTS);
    expect(await homeHtml()).toBe(renderToStaticMarkup(createElement(ProjectHome, {})));
  });
});
