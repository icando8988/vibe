import { describe, expect, it, vi } from "vitest";
import { collectTopics, getThreadsAutomationStatus, type CollectDeps, type StatusDeps } from "@/server/distribution/automation/threads/core";
import type { PublicFetchOutcome } from "@/server/distribution/automation/threads/safe-fetch";
import type { RpcClient } from "@/server/distribution/write-runner";

const ACTOR = "11111111-1111-4111-8111-111111111111";
const RSS = `<rss><channel>${[1, 2, 3, 4, 5, 6, 7]
  .map((i) => `<item><title>글 ${i}</title><link>https://news.example.com/a/${i}0000</link><description>${"요약".repeat(800)}</description></item>`)
  .join("")}<item><title>http 글</title><link>http://news.example.com/x</link></item></channel></rss>`;

function fd(o: Record<string, string>) {
  return { get: (k: string) => (k in o ? o[k] : null) };
}
function deps(over: Partial<CollectDeps> & { body?: string; ct?: string; rpcImpl?: (fn: string, p: Record<string, unknown>) => unknown } = {}) {
  const rpc = vi.fn(async (fn: string, p: Record<string, unknown>) => (over.rpcImpl ? over.rpcImpl(fn, p) : { data: { created: true, candidate_id: ACTOR }, error: null }));
  const fetchPublic = vi.fn(async (): Promise<PublicFetchOutcome> => ({ ok: true, body: over.body ?? RSS, contentType: over.ct ?? "application/rss+xml", finalUrl: "https://news.example.com/rss" }));
  const d: CollectDeps = {
    resolveActor: async () => ({ ok: true, actorId: ACTOR }),
    getClient: () => ({ rpc: rpc as unknown as RpcClient["rpc"] }),
    fetchPublic,
    ...over,
  };
  return { d, rpc, fetchPublic: (over.fetchPublic as typeof fetchPublic) ?? fetchPublic };
}
const ok = { sourceType: "rss", sourceUrl: "https://news.example.com/rss", count: "3", category: "기술" };

describe("글감 수집", () => {
  it("RSS 앞 N건을 기존 글감 만들기 함수로 넣고, 요약은 1,000자로 자르고 출처 이름은 호스트", async () => {
    const { d, rpc } = deps();
    expect(await collectTopics(d, fd(ok))).toEqual({ notice: "collect_done", created: 3, duplicates: 0 });
    expect(rpc).toHaveBeenCalledTimes(3);
    const [fn, p] = rpc.mock.calls[0] as [string, Record<string, unknown>];
    expect(fn).toBe("distribution_create_topic_candidate");
    expect(p).toMatchObject({ p_actor_id: ACTOR, p_title: "글 1", p_source_url: "https://news.example.com/a/10000", p_source_name: "news.example.com", p_category: "기술", p_source_date: null });
    expect([...(p.p_memo as string)].length).toBe(1000);
  });

  it("개수 기본 5, 중복은 따로 센다", async () => {
    let n = 0;
    const { d } = deps({ rpcImpl: () => ({ data: n++ % 2 ? { created: false, duplicate_of: ACTOR, duplicate_status: "new" } : { created: true, candidate_id: ACTOR }, error: null }) });
    expect(await collectTopics(d, fd({ ...ok, count: "" }))).toEqual({ notice: "collect_done", created: 3, duplicates: 2 });
  });

  it("관리자가 아니면 아무것도 읽지 않는다", async () => {
    const { d, fetchPublic, rpc } = deps({ resolveActor: async () => ({ ok: false, reason: "not_admin" as never }) });
    expect((await collectTopics(d, fd(ok))).notice).toBe("collect_denied");
    expect(fetchPublic).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    [{ sourceType: "html" }],
    [{ sourceUrl: "http://news.example.com/rss" }],
    [{ sourceUrl: "" }],
    [{ count: "0" }],
    [{ count: "11" }],
    [{ count: "3.5" }],
    [{ category: "가".repeat(51) }],
  ])("잘못된 입력 %o는 외부 요청 없이 collect_invalid", async (o) => {
    const { d, fetchPublic } = deps();
    expect((await collectTopics(d, fd({ ...ok, ...o } as Record<string, string>))).notice).toBe("collect_invalid");
    expect(fetchPublic).not.toHaveBeenCalled();
  });

  it("내부 주소는 외부 요청 없이 collect_blocked, 읽는 중 막히면(넘김·DNS) collect_blocked", async () => {
    const a = deps();
    expect((await collectTopics(a.d, fd({ ...ok, sourceUrl: "https://127.0.0.1/rss" }))).notice).toBe("collect_blocked");
    expect(a.fetchPublic).not.toHaveBeenCalled();
    const b = deps({ fetchPublic: async () => ({ ok: false, reason: "blocked" }) });
    expect((await collectTopics(b.d, fd(ok))).notice).toBe("collect_blocked");
    const c = deps({ fetchPublic: async () => ({ ok: false, reason: "not_text" }) });
    expect((await collectTopics(c.d, fd(ok))).notice).toBe("collect_fetch_failed");
  });

  it("RSS인데 피드가 아니거나 항목이 없으면 collect_empty", async () => {
    expect((await collectTopics(deps({ body: "<html></html>", ct: "text/html" }).d, fd(ok))).notice).toBe("collect_empty");
    expect((await collectTopics(deps({ body: "<rss><channel></channel></rss>" }).d, fd(ok))).notice).toBe("collect_empty");
  });

  it("주소 방식은 목록 링크를 뽑고 네이버 섹션은 옛 목록 주소로 읽는다", async () => {
    const html = `<a href="/article/1234567">기사 하나 제목</a><a href="/article/7654321">기사 둘 제목</a>`;
    const { d, fetchPublic, rpc } = deps({ body: html, ct: "text/html; charset=utf-8" });
    const r = await collectTopics(d, fd({ ...ok, sourceType: "url", sourceUrl: "https://news.naver.com/section/105", count: "5" }));
    expect(r).toEqual({ notice: "collect_done", created: 2, duplicates: 0 });
    expect(fetchPublic).toHaveBeenCalledWith("https://news.naver.com/main/list.naver?mode=LSD&mid=sec&sid1=105");
    expect((rpc.mock.calls[0] as [string, Record<string, unknown>])[1]).toMatchObject({ p_memo: "", p_source_name: "news.naver.com" });
  });

  it("DB 거절(42501)은 collect_denied, 모두 실패면 collect_failed, 연결 없음도 collect_failed", async () => {
    expect((await collectTopics(deps({ rpcImpl: () => ({ data: null, error: { code: "42501" } }) }).d, fd(ok))).notice).toBe("collect_denied");
    expect((await collectTopics(deps({ rpcImpl: () => ({ data: null, error: { code: "23514" } }) }).d, fd(ok))).notice).toBe("collect_failed");
    expect((await collectTopics(deps({ rpcImpl: () => { throw new Error("x"); } }).d, fd(ok))).notice).toBe("collect_failed");
    expect((await collectTopics(deps({ getClient: () => null }).d, fd(ok))).notice).toBe("collect_failed");
  });
});

describe("화면 상태", () => {
  const topic = (id: string, sourceUrl: string | null, sourceName: string | null) => ({ id, title: id, memo: "", sourceUrl, sourceName, category: null, sourceDate: null, status: "new" as const, convertedContentId: null, convertedAt: null, collectedBy: ACTOR, collectedAt: "2026-12-03T00:00:00Z", rowVersion: 1, updatedAt: "2026-12-03T00:00:00Z" });
  const conn = (channel: "threads" | "instagram", status: "connected" | "revoked", expired = false) => ({ id: ACTOR, channel, providerAccountId: "1", accountLabel: null, scopes: [], status, reauthReason: null, expiresAt: "2027-01-01T00:00:00Z", expired, keyVersion: 1, hasCredential: true, rowVersion: 1, createdAt: "x", updatedAt: "x" });
  function sd(over: Partial<StatusDeps> = {}): StatusDeps {
    return {
      resolveActor: async () => ({ ok: true, actorId: ACTOR }),
      readEnv: async () => ({ DISTRIBUTION_OPENAI_API_KEY: "sk-" + "a".repeat(30) }),
      generationFlag: () => "true",
      listConnections: async () => ({ status: "ok", connections: [conn("threads", "connected")] as never }),
      listTopics: async () => ({ status: "ok", data: [topic("수집", "https://a.example/1", "a.example"), topic("직접", null, null)] }),
      ...over,
    };
  }

  it("준비 세 가지와 수집 글감(출처 주소와 이름이 있는 것)만", async () => {
    const s = await getThreadsAutomationStatus(sd());
    if (s.status !== "ok") throw new Error(s.status);
    expect(s.readiness).toEqual({ openaiKey: true, generationEnabled: true, threadsConnected: true });
    expect(s.recent.map((t) => t.id)).toEqual(["수집"]);
    expect(JSON.stringify(s)).not.toContain("sk-");
  });

  it("연결이 끊겼거나 만료, 키 없음, 스위치 꺼짐", async () => {
    const s = await getThreadsAutomationStatus(sd({
      readEnv: async () => ({}),
      generationFlag: () => undefined,
      listConnections: async () => ({ status: "ok", connections: [conn("threads", "revoked"), conn("threads", "connected", true), conn("instagram", "connected")] as never }),
    }));
    expect(s).toMatchObject({ status: "ok", readiness: { openaiKey: false, generationEnabled: false, threadsConnected: false } });
  });

  it("관리자 아님은 denied(다른 읽기 0), 읽기 예외는 error", async () => {
    const readEnv = vi.fn();
    expect(await getThreadsAutomationStatus(sd({ resolveActor: async () => ({ ok: false, reason: "not_admin" as never }), readEnv }))).toEqual({ status: "denied" });
    expect(readEnv).not.toHaveBeenCalled();
    expect(await getThreadsAutomationStatus(sd({ listTopics: async () => { throw new Error("x"); } }))).toEqual({ status: "error" });
  });
});
