import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * 통합 로그인 토큰 끊김 → 다시 연결 안내(Claude-IT12master msg_b8d81979d472, CC-BACKEND-01 2026-12-05).
 * 근거: Graph API 오류 처리 안내(190·102 토큰, 10·200~299 권한), 통합 로그인 authentication("stop retrying and ask your client to connect again").
 * Meta 실호출 없음(가짜 fetch). 게시 스위치는 열린 것으로 가짜.
 */
vi.mock("server-only", () => ({}));
vi.mock("@/server/kit-instagram/lib/instagram/publishSwitch", () => ({ assertInstagramPublishOpen: async () => undefined }));

const TOKEN = "SECRET-TOKEN-abc123";
const base = { actorId: "u1", graphBase: "https://graph.facebook.com/v21.0", accessToken: TOKEN, igUserId: "1784", imageUrl: "https://x/a.jpg", caption: "c" };

function mockFetch(responses: Array<{ status: number; body: unknown }>) {
  const calls: string[] = [];
  const queue = [...responses];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    calls.push(String(input));
    const next = queue.shift();
    if (!next) throw new Error("예상 밖 호출");
    return new Response(JSON.stringify(next.body), { status: next.status });
  });
  return { calls, spy };
}
const metaErr = (code: number, subcode?: number, message = "Error validating access token") => ({
  status: code === 190 ? 400 : 403,
  body: { error: { message, type: "OAuthException", code, ...(subcode ? { error_subcode: subcode } : {}), fbtrace_id: "X" } },
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("1. 분류(classifyGraphError)", () => {
  it.each([
    [{ error: { code: 190, error_subcode: 460 } }, { kind: "token", code: 190, subcode: 460 }],
    [{ error: { code: 190 } }, { kind: "token", code: 190, subcode: null }],
    [{ error: { code: "190", error_subcode: "467" } }, { kind: "token", code: 190, subcode: 467 }],
    [{ error: { code: 102 } }, { kind: "token", code: 102, subcode: null }],
    [{ error: { code: 10 } }, { kind: "permission", code: 10, subcode: null }],
    [{ error: { code: 200 } }, { kind: "permission", code: 200, subcode: null }],
    [{ error: { code: 299 } }, { kind: "permission", code: 299, subcode: null }],
  ])("%j → %j", async (body, want) => {
    const { classifyGraphError } = await import("@/server/kit-instagram/lib/instagram/publish");
    expect(classifyGraphError(body)).toEqual(want);
  });
  it.each([[{ error: { code: 1 } }], [{ error: { code: 2 } }], [{ error: { code: 4 } }], [{ error: { code: 100 } }], [{ error: { code: 300 } }], [{ error: { code: 9007 } }], [{ error: {} }], [{}], [null], ["x"]])(
    "%j → null(예전처럼 Meta 문구)",
    async (body) => {
      const { classifyGraphError } = await import("@/server/kit-instagram/lib/instagram/publish");
      expect(classifyGraphError(body)).toBeNull();
    },
  );
});

describe("2. 게시: 끊김은 한 번에 멈추고(재시도 0) 쉬운 안내", () => {
  it("컨테이너 만들기에서 190/460 → 다시 연결 안내, Meta 호출 1번(원래 재시도 2회 자리)", async () => {
    const { publishInstagramPost, InstagramConnectionLostError } = await import("@/server/kit-instagram/lib/instagram/publish");
    const { calls } = mockFetch([metaErr(190, 460), metaErr(190, 460), metaErr(190, 460)]);
    const err = await publishInstagramPost(base).catch((e) => e);
    expect(err).toBeInstanceOf(InstagramConnectionLostError);
    expect(err.kind).toBe("token");
    expect(err.message).toContain("인스타그램 연결이 끊겼습니다");
    expect(err.message).toContain("「API키등록·플랫폼연동」에서 인스타그램을 다시 연결");
    expect(err.message).toContain("(Meta 오류 190/460)");
    expect(err.message).not.toContain(TOKEN);
    expect(err.message).not.toContain("Error validating");
    expect(calls).toHaveLength(1);
  });
  it("권한 빠짐(200) → 권한 안내, 재시도 0", async () => {
    const { publishInstagramPost } = await import("@/server/kit-instagram/lib/instagram/publish");
    const { calls } = mockFetch([metaErr(200, undefined, "Permissions error"), metaErr(200)]);
    const err = await publishInstagramPost(base).catch((e) => e);
    expect(err.kind).toBe("permission");
    expect(err.message).toContain("게시 권한(instagram_content_publish)");
    expect(calls).toHaveLength(1);
  });
  it("상태 확인(폴링) 중 190 → 바로 멈춤(계속 묻지 않음)", async () => {
    const { publishInstagramPost } = await import("@/server/kit-instagram/lib/instagram/publish");
    const { calls } = mockFetch([{ status: 200, body: { id: "C1" } }, metaErr(190, 463)]);
    const err = await publishInstagramPost(base).catch((e) => e);
    expect(err.kind).toBe("token");
    expect(calls).toHaveLength(2);
  });
  it("Meta Timeout은 예전처럼 재시도(다른 오류 동작 그대로)", async () => {
    const { publishInstagramPost } = await import("@/server/kit-instagram/lib/instagram/publish");
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const { calls } = mockFetch([
        { status: 500, body: { error: { message: "Timeout", code: 2 } } },
        { status: 200, body: { id: "C1" } },
        { status: 200, body: { status_code: "FINISHED" } },
        { status: 200, body: { id: "M1" } },
        { status: 200, body: { permalink: "https://instagram.com/p/x" } },
      ]);
      const p = publishInstagramPost(base);
      await vi.runAllTimersAsync();
      expect(await p).toEqual({ mediaId: "M1", permalink: "https://instagram.com/p/x" });
      expect(calls.filter((c) => c.endsWith("/1784/media"))).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("다른 Meta 오류(100)는 예전처럼 Meta 문구 그대로", async () => {
    const { publishInstagramPost, InstagramConnectionLostError } = await import("@/server/kit-instagram/lib/instagram/publish");
    mockFetch([{ status: 400, body: { error: { message: "Invalid parameter", code: 100 } } }]);
    const err = await publishInstagramPost(base).catch((e) => e);
    expect(err).not.toBeInstanceOf(InstagramConnectionLostError);
    expect(err.message).toBe("Invalid parameter");
  });
  it("media_publish에서 190도 재시도 0(원래 0) — 끊김 안내", async () => {
    const { publishInstagramPost } = await import("@/server/kit-instagram/lib/instagram/publish");
    const { calls } = mockFetch([{ status: 200, body: { id: "C1" } }, { status: 200, body: { status_code: "FINISHED" } }, metaErr(190)]);
    const err = await publishInstagramPost(base).catch((e) => e);
    expect(err.kind).toBe("token");
    expect(calls.filter((c) => c.includes("media_publish"))).toHaveLength(1);
  });
});

describe("3. 받는 쪽", () => {
  it("카드뉴스 즉시·예약 게시: 끊김이면 needConnect(연결 단추) — '인스타에서 확인' 안내 조건(!out.needConnect)에 안 걸림", () => {
    const src = readFileSync("src/server/kit-instagram/lib/cardnews/instagram/posts.ts", "utf8");
    expect(src).toContain("if (err instanceof InstagramConnectionLostError) return { ok: false, error: err.message, needConnect: true };");
    // 2026-12-07 예약 재시도 0으로 바뀜(tests/kit-instagram/cardnews-no-publish-retry.test.ts). 끊김은 확인 안내 없이 원래 문구 그대로.
    expect(src).toContain("!out.ok && !out.needConnect && isTransientPublishError(out.error) ? `${CHECK_ON_INSTAGRAM_NOTE} ${out.error}`");
  });
  it("예약 재시도 판정: 두 문구 모두 일시적 오류 아님", async () => {
    const { isTransientPublishError } = await import("@/server/kit-instagram/lib/cardnews/schedule");
    const { InstagramConnectionLostError } = await import("@/server/kit-instagram/lib/instagram/publish");
    expect(isTransientPublishError(new InstagramConnectionLostError("token", 190, 460).message)).toBe(false);
    expect(isTransientPublishError(new InstagramConnectionLostError("permission", 200, null).message)).toBe(false);
    expect(isTransientPublishError("Timeout")).toBe(true); // 예전 동작 그대로
  });
  it("게시글 게시(publish-core): 실패 문구를 그대로 error_message에 저장(끊김 안내가 게시글 목록에 보임)", () => {
    const src = readFileSync("src/server/kit-instagram/lib/posts/publish-core.ts", "utf8");
    expect(src).toContain('const errorMessage = error instanceof Error ? error.message : "알 수 없는 오류가 발생했습니다.";');
  });
  it("만료 안내(저장된 만료 시각)와 문구가 겹치지 않음", async () => {
    const { INSTAGRAM_TOKEN_LOST_MESSAGE } = await import("@/server/kit-instagram/lib/instagram/publish");
    expect(INSTAGRAM_TOKEN_LOST_MESSAGE).not.toContain("만료");
    expect(readFileSync("src/server/kit-instagram/lib/cardnews/instagram/posts.ts", "utf8")).toContain("인스타그램 연결이 만료되었습니다.");
  });
});
