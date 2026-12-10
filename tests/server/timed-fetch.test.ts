/**
 * 로그인·AI 요청 시간 제한(BE-LOGIN-AI-TIMEOUT-ON-87421E93, Claude-master msg_c238412cac95).
 * AbortSignal.timeout을 흉내 내 요청마다 건 한도(ms)를 기록하고, 응답이 오지 않는 가짜 fetch를 그 신호로 끊어
 * 실제로 기다리지 않고 14곳 모두 확인한다. 게시 요청(publish.ts)은 이 도우미를 쓰지 않는다(재시도 0 원칙 그대로).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const t = vi.hoisted(() => ({
  limits: [] as number[],
  controllers: [] as AbortController[],
  /** 순서대로 쓸 응답: "hang"은 신호가 끊길 때까지 기다림, "neterr"는 연결 실패, 그 밖은 JSON 본문 */
  replies: [] as Array<"hang" | "neterr" | unknown>,
  calls: [] as Array<{ url: string; signal: AbortSignal | undefined }>,
}));

beforeEach(() => {
  t.limits.length = 0;
  t.controllers.length = 0;
  t.replies.length = 0;
  t.calls.length = 0;
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
    t.limits.push(ms);
    const c = new AbortController();
    t.controllers.push(c);
    return c.signal;
  });
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    const signal = init?.signal ?? undefined;
    t.calls.push({ url: String(url), signal });
    const r = t.replies.shift();
    if (r === "neterr") return Promise.reject(new TypeError("fetch failed"));
    if (r === "hang") {
      return new Promise((_res, rej) => signal?.addEventListener("abort", () => rej(new DOMException("timed out", "TimeoutError"))));
    }
    return Promise.resolve(new Response(JSON.stringify(r ?? {}), { status: 200, headers: { "content-type": "application/json" } }));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 함수를 부르고, 응답 없는 요청이 걸리면 그 신호를 끊는다 */
async function runAndCut<T>(fn: () => Promise<T>): Promise<T> {
  const p = fn();
  p.catch(() => undefined); // 끊는 순간 실패해도 '처리 안 된 실패'로 잡히지 않게(결과 단언은 부른 쪽에서)
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 0));
    const last = t.controllers.at(-1);
    if (last && !last.signal.aborted && t.calls.length === t.controllers.length && t.replies.length === 0) last.abort();
  }
  return p;
}

const META = "인스타그램(Meta) 응답이 늦어 연결을 마치지 못했습니다. 잠시 뒤 다시 연결해 주세요.";
const AI = "AI 응답이 늦어 중단했습니다. 잠시 뒤 다시 시도해 주세요.";

describe("timedFetch 도우미", () => {
  it("본문을 다 읽어 같은 상태와 본문으로 돌려준다", async () => {
    const { timedFetch } = await import("@/server/http/timed-fetch");
    t.replies.push({ a: 1 });
    const res = await timedFetch("https://x.test", { method: "POST" }, 1234, "늦음");
    expect([res.status, res.ok, await res.json()]).toEqual([200, true, { a: 1 }]);
    expect(t.limits).toEqual([1234]);
    expect(t.calls[0]!.signal).toBe(t.controllers[0]!.signal);
  });

  it("시간이 넘으면 안내 문구로(이유 timeout), 연결 실패도 같은 문구(이유 network)", async () => {
    const { timedFetch, TimedFetchError } = await import("@/server/http/timed-fetch");
    t.replies.push("hang");
    await expect(runAndCut(() => timedFetch("https://x.test", undefined, 10, "늦음"))).rejects.toMatchObject({ name: "TimedFetchError", message: "늦음", reason: "timeout" });
    t.replies.push("neterr");
    const e = await timedFetch("https://x.test", undefined, 10, "늦음").catch((x) => x);
    expect(e).toBeInstanceOf(TimedFetchError);
    expect(e).toMatchObject({ message: "늦음", reason: "network" });
  });
});

describe("인스타 로그인 7곳: 15초, 넘으면 다시 연결 안내", () => {
  const client = () => import("@/server/kit-instagram/lib/instagram/client");

  it("Facebook 코드 교환과 장기 토큰 교환", async () => {
    const c = await client();
    t.replies.push("hang");
    await expect(runAndCut(() => c.exchangeFacebookCode("code", "123456", "s", "https://r.test"))).rejects.toThrow(META);
    t.replies.push("hang");
    await expect(runAndCut(() => c.exchangeForLongLivedFacebookToken("short", "123456", "s"))).rejects.toThrow(META);
    expect(t.limits).toEqual([15_000, 15_000]);
  });

  it("페이지 계정 찾기: 세 요청 모두 15초, 가운데에서 늦어도 안내", async () => {
    const c = await client();
    t.replies.push({ data: [{ id: "P1", access_token: "PT", name: "페이지" }] }, { instagram_business_account: { id: "IG1" } }, { username: "me" });
    expect(await c.findInstagramBusinessAccounts("U")).toEqual([{ pageId: "P1", pageName: "페이지", igUserId: "IG1", igUsername: "me" }]);
    expect(t.limits).toEqual([15_000, 15_000, 15_000]);
    expect(t.calls.every((x) => x.signal)).toBe(true);
    t.replies.push({ data: [{ id: "P1", access_token: "PT", name: "페이지" }] }, "hang");
    await expect(runAndCut(() => c.findInstagramBusinessAccounts("U"))).rejects.toThrow(META);
  });

  it("통합 로그인 코드 교환과 계정 찾기", async () => {
    const c = await client();
    t.replies.push("hang");
    await expect(runAndCut(() => c.exchangeUnifiedCode("code", "123456", "s", "https://r.test"))).rejects.toThrow(META);
    t.replies.push({ data: [{ id: "IG9", username: "u" }] });
    expect(await c.findUnifiedInstagramAccounts("T")).toEqual([{ pageId: "IG9", pageName: "", igUserId: "IG9", igUsername: "u" }]);
    t.replies.push("hang");
    await expect(runAndCut(() => c.findUnifiedInstagramAccounts("T"))).rejects.toThrow(META);
    expect(t.limits).toEqual([15_000, 15_000, 15_000]);
  });

  it("Meta가 오류를 돌려주면 예전처럼 Meta 문구(시간 제한 안내 아님)", async () => {
    const c = await client();
    vi.stubGlobal("fetch", (_u: string, init?: RequestInit) => {
      t.calls.push({ url: _u, signal: init?.signal ?? undefined });
      return Promise.resolve(new Response(JSON.stringify({ error: { message: "Invalid verification code format." } }), { status: 400 }));
    });
    await expect(c.exchangeFacebookCode("bad", "123456", "s", "https://r.test")).rejects.toThrow("Invalid verification code format.");
  });
});

describe("인스타 글 만들기 4곳: 짧은 글 60초, 3,000토큰 글 90초", () => {
  const gen = () => import("@/server/kit-instagram/lib/ai/generator");
  // 무거운 모듈 첫 불러오기를 첫 시험(5초 제한)이 떠안지 않게 미리(바쁠 때 5초를 넘겨 다음 시험까지 오염되던 흔들림)
  beforeAll(async () => {
    await gen();
  }, 60_000);

  it.each([
    ["generatePostContent", 60_000],
    ["generateCardNewsContent", 90_000],
    ["generateCardNewsCaption", 90_000],
    ["generateVisualPrompts", 90_000],
  ] as const)("%s → 한도 %i ms, 넘으면 다시 시도 안내", async (name, ms) => {
    const g = await gen();
    t.replies.push("hang");
    const call: () => Promise<unknown> = {
      generatePostContent: () => g.generatePostContent({ topic: "주제" }, "sk-test"),
      generateCardNewsContent: () => g.generateCardNewsContent({ topic: "주제" }, "sk-test"),
      generateCardNewsCaption: () => g.generateCardNewsCaption({ title: "제목", content: "본문" }, "sk-test"),
      generateVisualPrompts: () => g.generateVisualPrompts("본문", 3, "sk-test"),
    }[name];
    await expect(runAndCut(call)).rejects.toThrow(AI);
    expect(t.limits).toEqual([ms]);
    expect(t.calls[0]!.url).toBe("https://api.openai.com/v1/chat/completions");
  });
});

describe("글감 요약 3곳", () => {
  it("인스타 캡션 이어쓰기: 45초, 넘으면 원본 캡션 그대로(전체 실패 아님)", async () => {
    const { expandCaptionIfShort } = await import("@/server/kit-instagram/lib/ai/collector");
    t.replies.push("hang");
    expect(await runAndCut(() => expandCaptionIfShort("짧은 캡션", "제목", "sk-test"))).toBe("짧은 캡션");
    expect(t.limits).toEqual([45_000]);
  });

  it("인스타 글감 후보 만들기: 240초, 넘으면 다시 시도 안내", async () => {
    const { structureInstaCandidates } = await import("@/server/kit-instagram/lib/ai/collector");
    t.replies.push("hang");
    await expect(runAndCut(() => structureInstaCandidates({ rawText: "자료", maxItems: 3, apiKey: "sk-test" }))).rejects.toThrow(AI);
    expect(t.limits).toEqual([240_000]);
  });

  it("블로그 글감 후보 만들기: 240초, 넘으면 다시 시도 안내", async () => {
    const { structureBlogCandidates } = await import("@/app/admin/automation/blog/_utils/ai/collector");
    t.replies.push("hang");
    await expect(runAndCut(() => structureBlogCandidates({ rawText: "자료", maxItems: 3, apiKey: "sk-test" }))).rejects.toThrow(AI);
    expect(t.limits).toEqual([240_000]);
  });
});

describe("범위", () => {
  it("게시 요청 파일(publish.ts)은 이 도우미를 쓰지 않는다(마지막 게시 재시도 0, 결과 모름 처리 그대로)", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("src/server/kit-instagram/lib/instagram/publish.ts", "utf8")).not.toContain("timed-fetch");
  });

  it("네 파일에 한도 없는 OpenAI·Meta 로그인 fetch가 남지 않았다", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of [
      "src/server/kit-instagram/lib/instagram/client.ts",
      "src/server/kit-instagram/lib/ai/generator.ts",
      "src/server/kit-instagram/lib/ai/collector.ts",
      "src/app/admin/automation/blog/_utils/ai/collector.ts",
    ]) {
      const src = readFileSync(f, "utf8");
      const raw = src.split("\n").filter((l) => /\bawait fetch\(/.test(l) && !l.includes("NEWSBLUR_BASE"));
      expect({ f, raw }).toEqual({ f, raw: [] });
    }
  });
});

describe("R2: 부르는 화면의 실행 한도가 AI 한도보다 길다(Claude-test 살펴볼 점, msg_e48f4a6e0554)", () => {
  const maxDurationOf = async (file: string): Promise<number> => {
    const { readFileSync } = await import("node:fs");
    const found = [...readFileSync(file, "utf8").matchAll(/^export const maxDuration = (\d+);?$/gm)].map((m) => Number(m[1]));
    expect({ file, count: found.length }).toEqual({ file, count: 1 });
    return found[0] ?? Number.NaN;
  };

  it.each(["http", "perplexity", "rss"])("블로그 글감 %s 경로는 300초(글감 후보 AI 240초가 안에 듦)", async (name) => {
    const { OPENAI_BATCH_TIMEOUT_MS } = await import("@/server/http/timed-fetch");
    const sec = await maxDurationOf(`src/app/api/automation/blog/candidates/${name}/route.ts`);
    expect(sec).toBe(300);
    expect(OPENAI_BATCH_TIMEOUT_MS).toBeLessThan(sec * 1000);
  });

  it.each(["src/app/admin/automation/instagram/posts/new/page.tsx", "src/app/admin/automation/instagram/posts/[id]/edit/page.tsx"])(
    "인스타 글 화면 %s는 180초(캡션 90초 + 이어쓰기 45초, 즉시 게시 마지막 단계 120초가 모두 안에 듦)",
    async (file) => {
      const { OPENAI_LONG_TIMEOUT_MS, OPENAI_EXPAND_TIMEOUT_MS } = await import("@/server/http/timed-fetch");
      const { INSTAGRAM_FINAL_PUBLISH_TIMEOUT_MS } = await import("@/server/kit-instagram/lib/instagram/publish");
      const sec = await maxDurationOf(file);
      expect(sec).toBe(180);
      expect(OPENAI_LONG_TIMEOUT_MS + OPENAI_EXPAND_TIMEOUT_MS).toBeLessThan(sec * 1000);
      expect(INSTAGRAM_FINAL_PUBLISH_TIMEOUT_MS).toBeLessThan(sec * 1000);
      expect(OPENAI_EXPAND_TIMEOUT_MS).toBe(45_000); // 캡션 이어쓰기 45초는 그대로
    },
  );
});
