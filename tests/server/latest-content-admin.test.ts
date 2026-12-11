/**
 * 최신콘텐츠 노출 관리(관리자) 단위 시험 — 계약 BE-LATEST-CONTENT-R4-CONTRACT-20261212-CC-BACKEND-01.
 * admin-core(화면에서도 불러 씀)·admin-run(실행)·actions(서버 액션 파일 모양).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LATEST_CONTENT_CHANNELS } from "@/lib/content/latest-content";
import {
  INITIAL_LATEST_CONTENT_VISIBILITY_STATE,
  LATEST_CONTENT_VISIBILITY_NOTICES,
  LATEST_CONTENT_VISIBILITY_NOTICE_TEXT,
  latestContentAdminKey,
  latestContentAdminMode,
  latestContentNoticeOfDbError,
  parseLatestContentAdminKey,
  parseLatestContentVisibilityForm,
} from "@/server/latest-content/admin-core";
import { loadLatestContentAdmin, runLatestContentVisibility, type LatestContentAdminDeps } from "@/server/latest-content/admin-run";

const U1 = "40000000-0000-4000-8000-000000000001";
const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });
const row = (o: Partial<Record<string, unknown>> = {}) => ({
  source: "kit", ref: U1, url: "https://www.threads.net/@w/post/P1", published_at: "2026-11-30T11:59:00+00:00",
  title: null, text: "쓰레드 1", site: null, hidden: false, ...o,
});

type Call = { fn: string; params?: Record<string, unknown> };
function fake(answer: (c: Call) => { data: unknown; error: unknown } | Promise<never>, admin: LatestContentAdminDeps["resolveAdmin"] = async () => ({ ok: true })) {
  const calls: Call[] = [];
  const deps: LatestContentAdminDeps = {
    resolveAdmin: admin,
    getClient: async () => ({ rpc: (fn, params) => { calls.push({ fn, params }); return answer({ fn, params }) as PromiseLike<{ data: unknown; error: unknown }>; } }),
  };
  return { deps, calls };
}
const listOk = (items: unknown[] = [], shown = 0, hidden = 0) => ({ data: { shown, hidden, items }, error: null });

describe("admin-core", () => {
  it("화면용 파일은 서버 전용 모듈을 가져오지 않는다(가져오기는 lib/content/latest-content 하나)", () => {
    const src = readFileSync("src/server/latest-content/admin-core.ts", "utf8");
    expect(src.match(/^import .*$/gm)).toEqual([`import { LATEST_CONTENT_CHANNELS, type LatestContentChannel } from "@/lib/content/latest-content";`]);
    expect(src).not.toMatch(/^import ["']server-only["']/m);
  });

  it("서버 액션 파일은 'use server'와 비동기 함수 하나만 내보낸다, admin.ts는 server-only", () => {
    const act = readFileSync("src/app/admin/latest-content/actions.ts", "utf8");
    expect(act.startsWith(`"use server";`)).toBe(true);
    expect(act.match(/^export .*$/gm)).toEqual([expect.stringMatching(/^export async function setLatestContentVisibilityAction\(/)]);
    const adm = readFileSync("src/server/latest-content/admin.ts", "utf8");
    expect(adm).toContain(`import "server-only";`);
    expect(adm.match(/^export (async )?(function|const) \w+/gm)).toEqual(["export const latestContentAdminDeps", "export async function getLatestContentAdmin"]);
  });

  it("키 만들기·풀기, 틀린 키는 null", () => {
    for (const ref of [U1, `p:${U1}`, `c:${U1}`]) {
      const k = latestContentAdminKey({ channel: "instagram", source: "kit", ref });
      expect(parseLatestContentAdminKey(k)).toEqual({ channel: "instagram", source: "kit", ref });
    }
    for (const bad of [null, 3, "", "threads|kit", "blog|kit|x", "threads|x|y", "threads|kit|", "threads|kit|a b", "threads|kit|a|b", `threads|kit|${"a".repeat(81)}`]) {
      expect(parseLatestContentAdminKey(bad), String(bad)).toBeNull();
    }
  });

  it("화면 주소 값 → 조회 방식(틀리면 첫 응답)", () => {
    expect(latestContentAdminMode(undefined)).toEqual({ kind: "overview" });
    expect(latestContentAdminMode({ channel: "tistory", hiddenPage: "2" })).toEqual({ kind: "hidden_page", channel: "tistory", page: 2 });
    expect(latestContentAdminMode({ channel: "tistory", hiddenPage: 1000 })).toEqual({ kind: "hidden_page", channel: "tistory", page: 1000 });
    for (const o of [{ channel: "tistory" }, { channel: "blog", hiddenPage: "2" }, { channel: "tistory", hiddenPage: "0" }, { channel: "tistory", hiddenPage: "1001" },
      { channel: "tistory", hiddenPage: "1.5" }, { channel: "tistory", hiddenPage: "-1" }, { channel: "tistory", hiddenPage: ["2"] }, { channel: ["tistory"], hiddenPage: "2" }]) {
      expect(latestContentAdminMode(o), JSON.stringify(o)).toEqual({ kind: "overview" });
    }
  });

  it("양식 해석: key·hidden 1/0, 틀리면 ok=false(키 모양이 맞으면 key는 돌려줌)", () => {
    const k = `threads|kit|${U1}`;
    expect(parseLatestContentVisibilityForm(form({ key: k, hidden: "1" }))).toEqual({ ok: true, key: k, params: { p_channel: "threads", p_source: "kit", p_ref: U1, p_hidden: true } });
    expect(parseLatestContentVisibilityForm(form({ key: k, hidden: "0" }))).toMatchObject({ ok: true, params: { p_hidden: false } });
    expect(parseLatestContentVisibilityForm(form({ key: k, hidden: "true" }))).toEqual({ ok: false, key: k });
    expect(parseLatestContentVisibilityForm(form({ key: k }))).toEqual({ ok: false, key: k });
    expect(parseLatestContentVisibilityForm(form({ key: "x", hidden: "1" }))).toEqual({ ok: false, key: null });
  });

  it("DB 오류 → 안내, 안내 문구는 모든 코드에 있음, 처음 상태", () => {
    expect(latestContentNoticeOfDbError({ code: "42501" })).toBe("denied");
    expect(latestContentNoticeOfDbError({ code: "P0002" })).toBe("not_found");
    expect(latestContentNoticeOfDbError({ code: "22023" })).toBe("invalid");
    for (const e of [{ code: "40001" }, null, "x", {}]) expect(latestContentNoticeOfDbError(e)).toBe("error");
    expect(Object.keys(LATEST_CONTENT_VISIBILITY_NOTICE_TEXT).sort()).toEqual([...LATEST_CONTENT_VISIBILITY_NOTICES].sort());
    expect(INITIAL_LATEST_CONTENT_VISIBILITY_STATE).toEqual({ notice: null, key: null, seq: 0 });
  });
});

describe("목록 읽기", () => {
  it("관리자 아님·인증 설정 없음·연결 없음은 그대로, DB를 부르지 않는다", async () => {
    const d1 = fake(() => listOk(), async () => ({ ok: false, reason: "denied" }));
    expect(await loadLatestContentAdmin(d1.deps)).toEqual({ status: "denied" });
    const d2 = fake(() => listOk(), async () => ({ ok: false, reason: "not_ready" }));
    expect(await loadLatestContentAdmin(d2.deps)).toEqual({ status: "not_ready" });
    expect([...d1.calls, ...d2.calls]).toEqual([]);
    expect(await loadLatestContentAdmin({ resolveAdmin: async () => ({ ok: true }), getClient: async () => null })).toEqual({ status: "not_ready" });
  });

  it("첫 응답: 다섯 채널 overview, 수·hiddenMore, 최신순·key 한 번, 주소 판정에 걸린 항목은 뺌", async () => {
    const { deps, calls } = fake(({ params }) => {
      if (params!.p_channel === "threads") return listOk([
        row({ ref: U1, hidden: true, published_at: "2026-11-30T11:00:00Z" }),
        row({ ref: "40000000-0000-4000-8000-000000000002", url: "https://www.threads.net/@w/post/P2", published_at: "2026-11-30T12:00:00Z" }),
        row({ ref: "40000000-0000-4000-8000-000000000003", url: "https://evil.example.com/p" }),
        row({ ref: "40000000-0000-4000-8000-000000000004", url: "http://www.threads.net/@w/post/P4" }),
        row({ ref: "40000000-0000-4000-8000-000000000005", published_at: "2099-01-01T00:00:00Z", url: "https://www.threads.net/@w/post/P5" }),
      ], 3, 501);
      return listOk();
    });
    const r = await loadLatestContentAdmin(deps);
    expect(calls.map((c) => [c.fn, c.params]).sort()).toEqual(LATEST_CONTENT_CHANNELS.map((ch) => ["latest_content_admin_list", { p_channel: ch, p_mode: "overview", p_hidden_offset: null }]).sort());
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.data.hiddenPage).toBeNull();
    expect(r.data.channels.threads).toEqual({ state: "ok", shown: 3, hidden: 501, hiddenMore: true });
    expect(r.data.channels.tistory).toEqual({ state: "ok", shown: 0, hidden: 0, hiddenMore: false });
    expect(r.data.items.map((x) => [x.key, x.hidden, x.publishedAt])).toEqual([
      ["threads|kit|40000000-0000-4000-8000-000000000005", false, "2099-01-01T00:00:00.000Z"], // 미래 시각도 관리자에게는 보임
      ["threads|kit|40000000-0000-4000-8000-000000000002", false, "2026-11-30T12:00:00.000Z"],
      [`threads|kit|${U1}`, true, "2026-11-30T11:00:00.000Z"],
    ]);
    expect(r.data.items[2]).toEqual({ key: `threads|kit|${U1}`, channel: "threads", title: null, summary: "쓰레드 1", url: "https://www.threads.net/@w/post/P1", publishedAt: "2026-11-30T11:00:00.000Z", hidden: true });
  });

  it("쪽 넘김: 고른 채널만 hidden_page(offset (n-1)×500), 나머지는 counts, hasMore", async () => {
    const { deps, calls } = fake(({ params }) => params!.p_mode === "hidden_page" ? listOk([row({ hidden: true })], 0, 1001) : listOk([], 4, 2));
    const r = await loadLatestContentAdmin(deps, { channel: "threads", hiddenPage: "2" });
    expect(calls.find((c) => c.params!.p_channel === "threads")!.params).toEqual({ p_channel: "threads", p_mode: "hidden_page", p_hidden_offset: 500 });
    expect(calls.filter((c) => c.params!.p_mode === "counts").length).toBe(4);
    expect(r).toMatchObject({ status: "ok", data: { hiddenPage: { channel: "threads", page: 2, hasMore: true }, channels: { instagram: { state: "ok", shown: 4, hidden: 2, hiddenMore: false } } } });
    const r3 = await loadLatestContentAdmin(fake(({ params }) => listOk([], 0, params!.p_mode === "hidden_page" ? 1000 : 0)).deps, { channel: "threads", hiddenPage: 2 });
    expect(r3).toMatchObject({ data: { hiddenPage: { page: 2, hasMore: false } } });
  });

  it("한 채널 실패·모양 오류·예외는 그 채널만 error, 거부(42501)는 전체 denied", async () => {
    const r = await loadLatestContentAdmin(fake(({ params }) => {
      if (params!.p_channel === "instagram") return { data: null, error: { code: "XX000" } };
      if (params!.p_channel === "tistory") return listOk([{ ...row(), hidden: "yes" }]);
      if (params!.p_channel === "wordpress") return Promise.reject(new Error("net")) as never;
      if (params!.p_channel === "naver_blog") return { data: { shown: -1, hidden: 0, items: [] }, error: null };
      return listOk([row()], 1, 0);
    }).deps);
    expect(r).toMatchObject({ status: "ok", data: { channels: { instagram: { state: "error" }, tistory: { state: "error" }, wordpress: { state: "error" }, naver_blog: { state: "error" }, threads: { state: "ok", shown: 1 } } } });
    expect(await loadLatestContentAdmin(fake(({ params }) => params!.p_channel === "wordpress" ? { data: null, error: { code: "42501" } } : listOk()).deps)).toEqual({ status: "denied" });
  });
});

describe("노출 변경", () => {
  const k = `threads|kit|${U1}`;
  const parsed = (hidden: "1" | "0") => parseLatestContentVisibilityForm(form({ key: k, hidden }));
  const prev = { notice: null, key: null, seq: 4 };

  it("바뀜·그대로: hidden·shown·unchanged, 호출 인수, seq +1", async () => {
    const { deps, calls } = fake(({ params }) => ({ data: { changed: true, hidden: params!.p_hidden }, error: null }));
    expect(await runLatestContentVisibility(deps, parsed("1"), prev)).toEqual({ notice: "hidden", key: k, seq: 5 });
    expect(await runLatestContentVisibility(deps, parsed("0"), prev)).toEqual({ notice: "shown", key: k, seq: 5 });
    expect(calls[0]).toEqual({ fn: "latest_content_admin_set_hidden", params: { p_channel: "threads", p_source: "kit", p_ref: U1, p_hidden: true } });
    const same = fake(({ params }) => ({ data: { changed: false, hidden: params!.p_hidden }, error: null }));
    expect(await runLatestContentVisibility(same.deps, parsed("1"), prev)).toEqual({ notice: "unchanged", key: k, seq: 5 });
  });

  it("틀린 양식은 DB를 부르지 않고 invalid, 관리자 아님 denied, 인증 설정 없음·연결 없음 error", async () => {
    const f = fake(() => ({ data: null, error: null }));
    expect(await runLatestContentVisibility(f.deps, parseLatestContentVisibilityForm(form({ key: "x", hidden: "1" })), prev)).toEqual({ notice: "invalid", key: null, seq: 5 });
    expect(f.calls).toEqual([]);
    expect((await runLatestContentVisibility(fake(() => ({ data: null, error: null }), async () => ({ ok: false, reason: "denied" })).deps, parsed("1"), prev)).notice).toBe("denied");
    expect((await runLatestContentVisibility(fake(() => ({ data: null, error: null }), async () => ({ ok: false, reason: "not_ready" })).deps, parsed("1"), prev)).notice).toBe("error");
    expect((await runLatestContentVisibility({ resolveAdmin: async () => ({ ok: true }), getClient: async () => null }, parsed("1"), prev)).notice).toBe("error");
  });

  it("DB 오류 코드·이상한 응답·예외", async () => {
    for (const [code, notice] of [["42501", "denied"], ["P0002", "not_found"], ["22023", "invalid"], ["57014", "error"]] as const) {
      expect((await runLatestContentVisibility(fake(() => ({ data: null, error: { code } })).deps, parsed("1"), prev)).notice, code).toBe(notice);
    }
    for (const data of [null, { changed: "y", hidden: true }, { changed: true, hidden: false }, []]) {
      expect((await runLatestContentVisibility(fake(() => ({ data, error: null })).deps, parsed("1"), prev)).notice, JSON.stringify(data)).toBe("error");
    }
    expect((await runLatestContentVisibility(fake(() => Promise.reject(new Error("x")) as never).deps, parsed("1"), prev)).notice).toBe("error");
  });
});
