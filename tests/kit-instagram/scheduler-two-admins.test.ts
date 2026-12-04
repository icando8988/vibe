/**
 * 인스타 키트 이식 — 관리자 둘이 사이트 cron-job.org 키 하나를 함께 써도 서로의 예약 작업을 덮어쓰거나 끄지 않는다(Backend msg_40c48ca9c609).
 * cron-job.org는 가짜 fetch, DB는 메모리 표로 흉내 낸다. 피드(posts)·카드뉴스(cardnews/instagram) 두 예약 모듈 모두 확인한다.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/kit-instagram/lib/operatorKeys", () => ({ readKitKey: async () => "cj-test-key" }));

type Row = Record<string, unknown>;
const tables = new Map<string, Row[]>();
const rows = (t: string) => {
  if (!tables.has(t)) tables.set(t, []);
  return tables.get(t)!;
};

/** 이 시험에 필요한 만큼만 흉내 낸 supabase 질의(eq 거르기, maybeSingle, count head, insert, upsert, update) */
function query(table: string) {
  const filters: [string, unknown][] = [];
  let op: "select" | "update" = "select";
  let patch: Row = {};
  let countMode = false;
  const match = () => rows(table).filter((r) => filters.every(([k, v]) => r[k] === v));
  const q = {
    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      countMode = Boolean(opts?.head);
      return q;
    },
    eq(k: string, v: unknown) {
      filters.push([k, v]);
      return q;
    },
    update(p: Row) {
      op = "update";
      patch = p;
      return q;
    },
    insert(r: Row) {
      rows(table).push({ ...r });
      return Promise.resolve({ error: null });
    },
    upsert(r: Row, opts: { onConflict: string }) {
      const hit = rows(table).find((x) => x[opts.onConflict] === r[opts.onConflict]);
      if (hit) Object.assign(hit, r);
      else rows(table).push({ ...r });
      return Promise.resolve({ error: null });
    },
    maybeSingle() {
      return Promise.resolve({ data: match()[0] ?? null, error: null });
    },
    then(resolve: (v: unknown) => void) {
      if (op === "update") {
        for (const r of match()) Object.assign(r, patch);
        return resolve({ error: null });
      }
      if (countMode) return resolve({ count: match().length, error: null });
      return resolve({ data: match(), error: null });
    },
  };
  return q;
}
const service = { from: (t: string) => query(t) } as never;

// 가짜 cron-job.org: 작업 목록을 메모리에 둔다
type Job = { jobId: number; url: string; enabled: boolean; auth: string; lastStatus: number; lastExecution: number; nextExecution: null };
let jobs: Job[] = [];
let nextId = 1;
const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
  const url = new URL(String(input));
  const method = init?.method ?? "GET";
  const body = init?.body ? (JSON.parse(String(init.body)) as { job: { url?: string; enabled?: boolean; extendedData?: { headers: { Authorization: string } } } }) : null;
  const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
  if (url.pathname === "/jobs" && method === "GET") return ok({ jobs: jobs.map(({ auth: _a, ...j }) => j) });
  if (url.pathname === "/jobs" && method === "PUT") {
    const job: Job = { jobId: nextId++, url: body!.job.url!, enabled: true, auth: body!.job.extendedData!.headers.Authorization, lastStatus: 0, lastExecution: 0, nextExecution: null };
    jobs.push(job);
    return ok({ jobId: job.jobId });
  }
  const m = /^\/jobs\/(\d+)$/.exec(url.pathname);
  const job = m ? jobs.find((j) => j.jobId === Number(m[1])) : undefined;
  if (job && method === "PATCH") {
    if (body!.job.url) job.url = body!.job.url;
    if (typeof body!.job.enabled === "boolean") job.enabled = body!.job.enabled;
    if (body!.job.extendedData) job.auth = body!.job.extendedData.headers.Authorization;
    return ok({});
  }
  if (job && method === "DELETE") {
    jobs = jobs.filter((j) => j !== job);
    return ok({});
  }
  return new Response("", { status: 404 });
});
afterAll(() => {
  fetchSpy.mockRestore();
  vi.unstubAllEnvs();
});

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

const MODULES = [
  { name: "피드", mod: "@/server/kit-instagram/lib/posts/memberScheduler", table: "insta_member_scheduler", work: "insta_posts", path: "/api/automation/instagram/posts/dispatch-member" },
  { name: "카드뉴스", mod: "@/server/kit-instagram/lib/cardnews/instagram/memberScheduler", table: "cns_member_scheduler", work: "cns_insta_posts", path: "/api/automation/instagram/cardnews/instagram/dispatch-member" },
] as const;

describe.each(MODULES)("$name 예약: 관리자 둘이 키 하나를 함께 써도 작업이 나뉜다", ({ mod, table, work, path }) => {
  type Mod = {
    memberDispatchUrl: (u: string) => string;
    ensureMemberSchedulerRunning: (s: never, u: string, k: string) => Promise<{ paused: boolean }>;
    stopMemberSchedulerIfIdle: (s: never, u: string) => Promise<boolean>;
    memberIdForToken: (s: never, t: string) => Promise<string | null>;
  };
  let m: Mod;
  beforeEach(async () => {
    tables.clear();
    jobs = [];
    nextId = 1;
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://site.example");
    m = (await import(mod)) as Mod;
    rows("insta_posts");
    rows(work).push({ id: "a1", user_id: A, status: "scheduled" }, { id: "b1", user_id: B, status: "scheduled" });
  });

  it("주소가 회원마다 다르고, 같은 실행 경로에 schedule 값만 붙는다(회원 id 자체는 주소에 없음)", () => {
    const ua = m.memberDispatchUrl(A);
    const ub = m.memberDispatchUrl(B);
    expect(ua).not.toBe(ub);
    for (const u of [ua, ub]) {
      expect(u).toMatch(new RegExp(`^https://site\\.example${path.replace(/\//g, "\\/")}\\?schedule=[0-9a-f]{24}$`));
      expect(u).not.toContain(A);
      expect(u).not.toContain(B);
    }
    expect(m.memberDispatchUrl(A)).toBe(ua);
    expect(() => m.memberDispatchUrl("")).toThrow();
  });

  it("A 저장 뒤 B가 저장해도 A 작업(토큰)이 그대로이고, B 정지가 A 작업을 끄지 않는다", async () => {
    await m.ensureMemberSchedulerRunning(service, A, "cj-test-key");
    expect(jobs).toHaveLength(1);
    const jobA = { ...jobs[0]! };
    await m.ensureMemberSchedulerRunning(service, B, "cj-test-key");
    expect(jobs).toHaveLength(2);
    const nowA = jobs.find((j) => j.jobId === jobA.jobId)!;
    expect(nowA.auth).toBe(jobA.auth);
    expect(nowA.url).toBe(m.memberDispatchUrl(A));
    expect(jobs.find((j) => j.jobId !== jobA.jobId)!.url).toBe(m.memberDispatchUrl(B));

    // 각 작업의 토큰은 자기 회원으로만 풀린다
    const tokenOf = (j: Job) => j.auth.replace(/^Bearer /, "");
    expect(await m.memberIdForToken(service, tokenOf(nowA))).toBe(A);
    expect(await m.memberIdForToken(service, tokenOf(jobs.find((j) => j.jobId !== jobA.jobId)!))).toBe(B);

    // B의 남은 예약이 0 → B 작업만 꺼지고 A 작업은 켜진 채
    rows(work).find((r) => r.user_id === B)!.status = "published";
    expect(await m.stopMemberSchedulerIfIdle(service, B)).toBe(true);
    expect(jobs.find((j) => j.url === m.memberDispatchUrl(B))!.enabled).toBe(false);
    expect(jobs.find((j) => j.url === m.memberDispatchUrl(A))!.enabled).toBe(true);
    expect(rows(table).find((r) => r.user_id === A)!.active).toBe(true);
    // A는 예약이 남아 있어 끄지 않는다
    expect(await m.stopMemberSchedulerIfIdle(service, A)).toBe(false);
    expect(jobs.find((j) => j.url === m.memberDispatchUrl(A))!.enabled).toBe(true);
  });
});
