import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * 게시 외 경로 연결 끊김 점검(지휘자 배정 msg_edbe0295e135, CC-BACKEND-01 2026-12-05). Meta 실호출 없음(가짜 fetch).
 * 1) Threads 키트 상태 확인 반복: 401·190이면 바로 멈추고 다시 연결 안내(예전: 60초 묻다가 "처리 시간 초과").
 * 2) 카드뉴스 공식 수집(business_discovery): 190·102·10·200~299면 게시와 같은 다시 연결 안내.
 */
vi.mock("server-only", () => ({}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("1. Threads 키트 판정(threadsConnectionLost)", () => {
  it.each([
    [401, { error: { code: 190 } }, true],
    [400, { error: { code: 190 } }, true],
    [401, null, true],
    [400, { error: { code: 100 } }, false],
    [500, { error: { code: 2 } }, false],
    [429, { error: { code: 4 } }, false],
    [403, { error: { code: 10 } }, false], // 배포 쪽 classify와 같은 기준(권한은 rejected로 따로)
  ])("상태 %i, 본문 %j → 끊김 %s", async (status, body, want) => {
    const { threadsConnectionLost, ThreadsConnectionLostError } = await import("@/kits/threads/lib/threads/client");
    const r = threadsConnectionLost(status, body);
    expect(r !== null).toBe(want);
    if (r) {
      expect(r).toBeInstanceOf(ThreadsConnectionLostError);
      expect(r.message).toContain("Threads 연결이 끊겼습니다");
      expect(r.message).toContain("「API키등록·플랫폼연동」에서 Threads를 다시 연결");
    }
  });
});

describe("2. Threads 키트 상태 확인 반복(소스)", () => {
  const src = readFileSync("src/kits/threads/lib/threads/client.ts", "utf8");
  it("오류 응답이면 판정하고, 끊김이면 바로 던진다(그 밖은 예전처럼 다시 묻기)", () => {
    const loop = src.slice(src.indexOf("async function waitForContainerReady"), src.indexOf("async function publishThreadsContainer"));
    expect(loop).toContain("if (!res.ok) {");
    expect(loop).toContain("const lost = threadsConnectionLost(res.status, await res.json().catch(() => null));");
    expect(loop).toContain("if (lost) throw lost;");
    expect(loop).toContain("await new Promise((resolve) => setTimeout(resolve, intervalMs));");
    expect(loop).toContain("미디어 컨테이너 처리 시간 초과");
  });
  it("문구에 토큰·Meta 원문 자리가 없다(코드 번호만)", async () => {
    const { ThreadsConnectionLostError } = await import("@/kits/threads/lib/threads/client");
    expect(new ThreadsConnectionLostError(400, 190).message).toMatch(/\(Meta 오류 190\)$/);
    expect(new ThreadsConnectionLostError(401, null).message).toMatch(/\(Meta 오류 401\)$/);
  });
});

describe("3. 카드뉴스 공식 수집(소스)", () => {
  const src = readFileSync("src/app/api/automation/instagram/cardnews/remake/collect/route.ts", "utf8");
  it("business_discovery 실패 때 끊김·권한 판정 → 게시와 같은 안내, BlockedUrlError(400으로 화면에 그대로)", () => {
    expect(src).toContain('import { InstagramConnectionLostError, classifyGraphError } from "@/server/kit-instagram/lib/instagram/publish";');
    expect(src).toContain("const lost = classifyGraphError(d);");
    expect(src).toContain("if (lost) throw new BlockedUrlError(new InstagramConnectionLostError(lost.kind, lost.code, lost.subcode).message);");
    expect(src).toContain("if (e instanceof BlockedUrlError) return json(400, { error: e.message });");
  });
  it("계정 없음 안내·그 밖 안내는 그대로", () => {
    expect(src).toContain("계정을 찾지 못했습니다. 프로페셔널(비즈니스·크리에이터) 공개 계정만 가져올 수 있습니다.");
    expect(src).toContain("인스타 공식 API에서 게시물을 가져오지 못했습니다. 인스타 연결을 다시 확인해 주세요.");
  });
  it("판정 결과: 190 → 끊김 문구, 10 → 권한 문구", async () => {
    const { classifyGraphError, InstagramConnectionLostError } = await import("@/server/kit-instagram/lib/instagram/publish");
    const t = classifyGraphError({ error: { code: 190, error_subcode: 458 } })!;
    expect(new InstagramConnectionLostError(t.kind, t.code, t.subcode).message).toContain("인스타그램 연결이 끊겼습니다");
    const p = classifyGraphError({ error: { code: 10 } })!;
    expect(new InstagramConnectionLostError(p.kind, p.code, p.subcode).message).toContain("게시 권한");
  });
});

describe("4. Threads 키트 상태 확인 반복(실제 실행, 가짜 fetch)", () => {
  const base = { accessToken: "T", threadsUserId: "u1", text: "글", imageUrl: "https://x/a.jpg" };
  it("이미지 1장: 컨테이너 뒤 상태 확인이 190이면 한 번 묻고 바로 끊김 안내(게시 호출 0)", async () => {
    const { publishThreadsPost, ThreadsConnectionLostError } = await import("@/kits/threads/lib/threads/client");
    const calls: string[] = [];
    const queue = [
      { status: 200, body: { id: "C1" } },
      { status: 400, body: { error: { message: "Error validating access token", code: 190 } } },
    ];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      calls.push(String(input));
      const n = queue.shift();
      if (!n) throw new Error("예상 밖 호출");
      return new Response(JSON.stringify(n.body), { status: n.status });
    });
    const err = await publishThreadsPost(base).catch((e) => e);
    expect(err).toBeInstanceOf(ThreadsConnectionLostError);
    expect(err.message).not.toContain("Error validating");
    expect(calls).toHaveLength(2);
    expect(calls.some((c) => c.includes("threads_publish"))).toBe(false);
  });
  it("상태 확인이 500이면 예전처럼 다시 묻고, 다음에 FINISHED면 계속 진행", async () => {
    const { publishThreadsPost } = await import("@/kits/threads/lib/threads/client");
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const calls: string[] = [];
    const queue = [
      { status: 200, body: { id: "C1" } },
      { status: 500, body: { error: { code: 2 } } },
      { status: 200, body: { status: "FINISHED" } },
    ];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      calls.push(String(input));
      const n = queue.shift();
      if (!n) throw new Error("멈춤 확인용");
      return new Response(JSON.stringify(n.body), { status: n.status });
    });
    const p = publishThreadsPost(base).catch((e) => e);
    await vi.runAllTimersAsync();
    await p;
    // 상태 확인 2번(500 → FINISHED) 뒤 게시 단계로 넘어갔다(그 뒤 호출은 이 시험 밖)
    expect(calls.filter((c) => c.includes("fields=status"))).toHaveLength(2);
    expect(calls.length).toBeGreaterThanOrEqual(4);
  });
});

describe("5. Threads 키트 컨테이너 만들기·게시 단계(지휘자 승인 msg_8eb03d7256ad)", () => {
  const base = { accessToken: "T", threadsUserId: "u1", text: "글" };
  function mock(queue: Array<{ status: number; body: unknown } | "network">) {
    const calls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      calls.push(String(input));
      const n = queue.shift();
      if (!n) throw new Error("예상 밖 호출");
      if (n === "network") throw new TypeError("fetch failed");
      return new Response(JSON.stringify(n.body), { status: n.status });
    });
    return calls;
  }
  it("컨테이너 만들기 190 → 다시 연결 안내(Meta 원문 없음), 호출 1번", async () => {
    const { publishThreadsPost, ThreadsConnectionLostError } = await import("@/kits/threads/lib/threads/client");
    const calls = mock([{ status: 400, body: { error: { message: "Error validating access token", code: 190 } } }]);
    const err = await publishThreadsPost(base).catch((e) => e);
    expect(err).toBeInstanceOf(ThreadsConnectionLostError);
    expect(err.message).not.toContain("Error validating");
    expect(calls).toHaveLength(1);
  });
  it("컨테이너 만들기 다른 오류(100)는 예전처럼 Meta 문구", async () => {
    const { publishThreadsPost, ThreadsConnectionLostError } = await import("@/kits/threads/lib/threads/client");
    mock([{ status: 400, body: { error: { message: "Invalid parameter", code: 100 } } }]);
    const err = await publishThreadsPost(base).catch((e) => e);
    expect(err).not.toBeInstanceOf(ThreadsConnectionLostError);
    expect(err.message).toBe("Invalid parameter");
  });
  it("게시 단계 401/190 → 다시 연결 안내(게시 거절 확정), 게시 호출 1번", async () => {
    const { publishThreadsPost, ThreadsConnectionLostError } = await import("@/kits/threads/lib/threads/client");
    const calls = mock([{ status: 200, body: { id: "C1" } }, { status: 401, body: { error: { message: "x", code: 190 } } }]);
    const err = await publishThreadsPost(base).catch((e) => e);
    expect(err).toBeInstanceOf(ThreadsConnectionLostError);
    expect(calls.filter((c) => c.includes("threads_publish"))).toHaveLength(1);
  });
  it("게시 단계 5xx는 코드 190이 와도 예전처럼 '결과 모름'(중복 방지 규칙 그대로)", async () => {
    const { publishThreadsPost, isThreadsPublishOutcomeUnknown } = await import("@/kits/threads/lib/threads/client");
    mock([{ status: 200, body: { id: "C1" } }, { status: 500, body: { error: { message: "x", code: 190 } } }]);
    const err = await publishThreadsPost(base).catch((e) => e);
    expect(isThreadsPublishOutcomeUnknown(err)).toBe(true);
  });
  it("게시 단계 네트워크 오류도 예전처럼 '결과 모름'", async () => {
    const { publishThreadsPost, isThreadsPublishOutcomeUnknown } = await import("@/kits/threads/lib/threads/client");
    mock([{ status: 200, body: { id: "C1" } }, "network"]);
    expect(isThreadsPublishOutcomeUnknown(await publishThreadsPost(base).catch((e) => e))).toBe(true);
  });
  it("연결하는 순간의 호출 3곳은 parseThreadsResponse 그대로(원인 문구)", () => {
    const src = readFileSync("src/kits/threads/lib/threads/client.ts", "utf8");
    expect(src).toContain("return parseThreadsResponse<ThreadsTokenExchangeResponse>(response);");
    expect(src).toContain("return parseThreadsResponse<ThreadsLongLivedTokenResponse>(response);");
    expect(src).toContain("return parseThreadsResponse<ThreadsUserProfile>(response);");
    // BE-THREADS-PUBLISH-SAFETY: 컨테이너 만들기 3곳이 시간 제한 있는 postContainer 하나를 함께 쓴다(그 안에서 parsePostingResponse).
    expect(src.match(/parsePostingResponse<ThreadsContainerResponse>\(response\)/g)).toHaveLength(1);
    expect(src.match(/return postContainer\(`\$\{GRAPH_BASE\}\/v1\.0\/\$\{threadsUserId\}\/threads`, body\);/g)).toHaveLength(3);
  });
});
