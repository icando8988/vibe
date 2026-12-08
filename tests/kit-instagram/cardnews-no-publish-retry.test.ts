import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 카드뉴스 예약 게시 재시도 0(주인님 결정 2026-12-04 "게시는 다시 보내지 않기", master msg_a63558f88b20, CC-BACKEND-01 2026-12-07).
 * 일시 오류·시간 초과는 다시 예약하지 않고 실패로 남기며 '인스타에서 확인' 안내를 붙인다. 중복 확인 장치는 그대로.
 * Meta·Supabase 실호출 없음(가짜 DB·가짜 게시 함수·가짜 fetch).
 */
vi.mock("server-only", () => ({}));
vi.mock("@/server/kit-instagram/lib/cardnews/access", () => ({ THIS_PROGRAM_SLUG: "cardnews-studio" }));
vi.mock("@/server/kit-instagram/lib/cardnews/programAccess", () => ({ checkProgramAccess: async () => ({ allowed: true }) }));
vi.mock("@/server/kit-instagram/lib/retentionExempt", () => ({ loadRetentionExemptIds: async () => new Set(), exemptInFilter: () => null }));
vi.mock("@/server/kit-instagram/lib/cardnews/instagram/memberAccount", () => ({
  getMemberInstagramAccount: async () => ({ igUserId: "1784", accessToken: "TOK-secret", authMethod: "facebook_login", username: "me", expired: false }),
}));

const g = vi.hoisted(() => ({
  due: [] as Record<string, unknown>[],
  updates: [] as Record<string, unknown>[],
  removed: [] as string[][],
  publishCalls: 0,
  publishImpl: (async () => ({ mediaId: "m1", permalink: "https://instagram.com/p/x" })) as () => Promise<{ mediaId: string; permalink: string }>,
}));

vi.mock("@/server/kit-instagram/lib/instagram/publish", async (orig) => {
  const real = await orig<typeof import("@/server/kit-instagram/lib/instagram/publish")>();
  const fake = async () => {
    g.publishCalls += 1;
    return g.publishImpl();
  };
  return { ...real, publishInstagramPost: fake, publishInstagramCarousel: fake };
});

vi.mock("@/server/kit-instagram/lib/cardnews/supabase/admin", () => ({
  createAdminClient: () => ({
    storage: {
      from: () => ({
        getPublicUrl: (p: string) => ({ data: { publicUrl: `https://cdn.example/${p}` } }),
        remove: async (paths: string[]) => {
          g.removed.push(paths);
          return { error: null };
        },
      }),
    },
    from: () => {
      let fields: Record<string, unknown> | null = null;
      const b = {
        select: () => b,
        eq: () => b,
        lte: () => b,
        not: () => b,
        order: () => b,
        limit: async () => ({ data: g.due }),
        update: (f: Record<string, unknown>) => {
          fields = f;
          return b;
        },
        maybeSingle: async () => ({ data: { id: "claimed" } }),
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
          if (fields) g.updates.push(fields);
          return Promise.resolve({ error: null }).then(res, rej);
        },
      };
      return b;
    },
  }),
}));

const CAPTION = "🌿 오늘의 카드뉴스\n\n본문";
const post = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  user_id: "u1",
  image_paths: ["u1/insta/a.jpg", "u1/insta/b.jpg"],
  caption: CAPTION,
  error_message: null,
  updated_at: new Date().toISOString(),
  scheduled_at: new Date(Date.now() - 60_000).toISOString(),
  ...over,
});
const lastUpdate = () => g.updates[g.updates.length - 1]!;

beforeEach(() => {
  g.due = [post()];
  g.updates.length = 0;
  g.removed.length = 0;
  g.publishCalls = 0;
  g.publishImpl = async () => ({ mediaId: "m1", permalink: "https://instagram.com/p/x" });
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function dispatch() {
  const { dispatchDuePosts } = await import("@/server/kit-instagram/lib/cardnews/instagram/posts");
  return dispatchDuePosts(10);
}

describe("1. 일시 오류는 다시 예약하지 않고 실패 + 확인 안내", () => {
  it.each([["Timeout"], ["Graph API 요청이 실패했습니다. (500)"], ["fetch failed"], ["Service temporarily unavailable"]])("%s → 게시 1번, failed, 확인 안내", async (msg) => {
    g.publishImpl = async () => {
      throw new Error(msg);
    };
    const { CHECK_ON_INSTAGRAM_NOTE } = await import("@/server/kit-instagram/lib/cardnews/instagram/posts");
    const r = await dispatch();
    expect(g.publishCalls).toBe(1);
    expect(r).toEqual([{ id: "p1", status: "failed" }]);
    expect(g.updates.some((u) => u.status === "scheduled")).toBe(false);
    expect(lastUpdate().status).toBe("failed");
    expect(String(lastUpdate().error_message).startsWith(CHECK_ON_INSTAGRAM_NOTE)).toBe(true);
    expect(String(lastUpdate().error_message)).toContain(msg);
    expect(String(lastUpdate().error_message)).not.toContain("TOK-secret");
    expect(String(lastUpdate().error_message).length).toBeLessThanOrEqual(400);
  });

  it("같은 실행 안에서도, 다음 실행에서도 두 번째 게시 없음", async () => {
    g.publishImpl = async () => {
      throw new Error("Timeout");
    };
    await dispatch();
    g.due = []; // 실패로 끝나 예약 목록에서 빠짐
    await dispatch();
    expect(g.publishCalls).toBe(1);
  });
});

describe("2. 일시 오류가 아니면 예전 문구 그대로", () => {
  it("연결 끊김 → 확인 안내 없이 다시 연결 안내", async () => {
    const { InstagramConnectionLostError } = await import("@/server/kit-instagram/lib/instagram/publish");
    g.publishImpl = async () => {
      throw new InstagramConnectionLostError("token", 190, 460);
    };
    const { CHECK_ON_INSTAGRAM_NOTE } = await import("@/server/kit-instagram/lib/cardnews/instagram/posts");
    await dispatch();
    expect(lastUpdate().status).toBe("failed");
    expect(String(lastUpdate().error_message)).not.toContain(CHECK_ON_INSTAGRAM_NOTE);
  });
  it("형식 오류 → 실패 문구 그대로", async () => {
    g.publishImpl = async () => {
      throw new Error("Invalid image format");
    };
    await dispatch();
    expect(lastUpdate()).toEqual({ status: "failed", error_message: "인스타그램 게시에 실패했습니다. Invalid image format", updated_at: expect.any(String) });
  });
  it("성공 → 게시됨", async () => {
    await dispatch();
    expect(g.publishCalls).toBe(1);
    expect(lastUpdate().status).toBe("published");
  });
});

describe("3. 예전 수정본이 남긴 '다시 시도 대기' 글", () => {
  const legacy = () => post({ error_message: "1차 실패 — 10분 뒤 한 번 더 시도합니다. 인스타그램 게시에 실패했습니다. Timeout" });

  it("인스타에 같은 캡션이 있으면 게시됨으로(중복 확인 장치 유지), 게시 0번", async () => {
    g.due = [legacy()];
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: [{ caption: CAPTION, timestamp: new Date().toISOString(), permalink: "https://instagram.com/p/dup" }] }), { status: 200 }),
    );
    const { ALREADY_POSTED_NOTE } = await import("@/server/kit-instagram/lib/cardnews/instagram/posts");
    const r = await dispatch();
    expect(g.publishCalls).toBe(0);
    expect(r).toEqual([{ id: "p1", status: "already_published" }]);
    expect(lastUpdate()).toMatchObject({ status: "published", permalink: "https://instagram.com/p/dup", error_message: ALREADY_POSTED_NOTE });
  });

  it("인스타에 없으면 두 번째 게시 없이 실패 + 확인 안내(1차 오류도 남김)", async () => {
    g.due = [legacy()];
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: [] }), { status: 200 }));
    const { CHECK_ON_INSTAGRAM_NOTE } = await import("@/server/kit-instagram/lib/cardnews/instagram/posts");
    const r = await dispatch();
    expect(g.publishCalls).toBe(0);
    expect(r).toEqual([{ id: "p1", status: "failed" }]);
    expect(lastUpdate().status).toBe("failed");
    expect(String(lastUpdate().error_message).startsWith(CHECK_ON_INSTAGRAM_NOTE)).toBe(true);
    expect(String(lastUpdate().error_message)).toContain("1차 실패");
    expect(g.removed).toEqual([["u1/insta/a.jpg", "u1/insta/b.jpg"]]);
  });

  // 대기 글 판정은 「1차 실패」로 시작하는 사유만(Tester 참고 2026-12-07). 판정을 '사유가 있으면 모두'나 '중간에 있어도'로 넓히면 아래가 깨진다.
  it.each([["메모가 남은 예약 글"], ["메모 1차 실패 — 이전 기록"], [" 1차 실패 — 앞에 빈칸"]])("사유가 「1차 실패」로 시작하지 않으면(%s) 대기 글이 아님 → 보통 게시 1번", async (note) => {
    g.due = [post({ error_message: note })];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: [] }), { status: 200 }));
    const r = await dispatch();
    expect(fetchSpy).not.toHaveBeenCalled(); // 중복 확인(최근 글 조회)을 돌리지 않음
    expect(g.publishCalls).toBe(1);
    expect(r).toEqual([{ id: "p1", status: "published" }]);
    expect(lastUpdate().status).toBe("published");
  });

  it("최근 글 조회가 실패해도 게시 0번, 실패로", async () => {
    g.due = [legacy()];
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("x", { status: 500 }));
    await dispatch();
    expect(g.publishCalls).toBe(0);
    expect(lastUpdate().status).toBe("failed");
  });
});

describe("4. 게시 기록 시각 문구(postTimeLabel)", () => {
  const at = "2026-12-07T03:00:00.000Z";
  const row = (over: Record<string, unknown>) => ({ status: "scheduled", scheduled_at: at, published_at: null, created_at: at, error_message: null, ...over }) as never;
  it("예전 대기 글은 '다시 시도'로 보이지 않고 결과 확인 대기", async () => {
    const { postTimeLabel } = await import("@/server/kit-instagram/lib/cardnews/instagram/postsClient");
    const label = postTimeLabel(row({ error_message: "1차 실패 — 10분 뒤 한 번 더 시도합니다. Timeout" }));
    expect(label).toMatch(/게시 결과 확인 대기$/);
    expect(label).not.toMatch(/다시|재시도/);
  });
  it("보통 예약 글은 예전처럼 예약", async () => {
    const { postTimeLabel } = await import("@/server/kit-instagram/lib/cardnews/instagram/postsClient");
    expect(postTimeLabel(row({}))).toMatch(/ 예약$/);
  });
  it("소스에 '다시 시도 예정' 문구가 남지 않음", () => {
    expect(readFileSync("src/server/kit-instagram/lib/cardnews/instagram/postsClient.ts", "utf8")).not.toContain("다시 시도 예정");
  });
});

describe("4-2. 게시 기록 사유 문구(postNoteText)", () => {
  const legacy = "1차 실패 — 10분 뒤 한 번 더 시도합니다. 인스타그램 게시에 실패했습니다. Timeout";
  it("예약 대기 글은 '한 번 더 시도'가 아니라 확인만 한다고 보인다", async () => {
    const { postNoteText } = await import("@/server/kit-instagram/lib/cardnews/instagram/postsClient");
    const text = String(postNoteText({ status: "scheduled", error_message: legacy }));
    expect(text).not.toMatch(/한 번 더 시도|다시 시도|재시도/);
    expect(text).toContain("다시 올리지 않고");
    expect(text).toContain("첫 시도 오류: 인스타그램 게시에 실패했습니다. Timeout");
    expect(text.split("실패했습니다").length - 1).toBe(1);
  });
  it("오류 글에 '실패'가 없어도 첫 시도 오류라는 뜻은 남는다", async () => {
    const { postNoteText } = await import("@/server/kit-instagram/lib/cardnews/instagram/postsClient");
    const text = String(postNoteText({ status: "scheduled", error_message: "1차 실패 — 10분 뒤 한 번 더 시도합니다. Timeout" }));
    expect(text).toBe("다시 올리지 않고, 다음 실행에서 인스타그램에 올라갔는지만 확인합니다. 첫 시도 오류: Timeout");
  });
  it("실패로 끝난 글의 괄호 안 예전 문장도 첫 오류로 바뀐다", async () => {
    const { postNoteText } = await import("@/server/kit-instagram/lib/cardnews/instagram/postsClient");
    const { CHECK_ON_INSTAGRAM_NOTE } = await import("@/server/kit-instagram/lib/cardnews/instagram/posts");
    const text = String(postNoteText({ status: "failed", error_message: `${CHECK_ON_INSTAGRAM_NOTE} (${legacy})` }));
    expect(text).toBe(`${CHECK_ON_INSTAGRAM_NOTE} (첫 오류: 인스타그램 게시에 실패했습니다. Timeout)`);
  });
  it("다른 사유와 빈 사유는 그대로", async () => {
    const { postNoteText } = await import("@/server/kit-instagram/lib/cardnews/instagram/postsClient");
    expect(postNoteText({ status: "failed", error_message: "인스타그램 게시에 실패했습니다. Invalid image format" })).toBe("인스타그램 게시에 실패했습니다. Invalid image format");
    expect(postNoteText({ status: "scheduled", error_message: null })).toBeNull();
  });
  it("두 화면이 사유를 그대로 찍지 않고 postNoteText를 쓴다", () => {
    for (const f of ["src/components/kit-instagram/cardnews/CardnewsPostsSection.tsx", "src/components/kit-instagram/cardnews/studio/InstagramPublishPanel.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src).toContain("postNoteText(p)");
      expect(src).not.toMatch(/text-(amber|red)-\d+[^"]*"[^>]*>\{p\.error_message\}/);
    }
  });
});

describe("5. 소스 고정", () => {
  const src = readFileSync("src/server/kit-instagram/lib/cardnews/instagram/posts.ts", "utf8");
  it("예약 게시가 글을 다시 scheduled로 돌리는 곳이 없음", () => {
    expect(src).not.toMatch(/status:\s*"scheduled"/);
    expect(src).not.toContain("RETRY_DELAY_MS");
  });
  it("즉시 게시 경로도 다시 게시하지 않음(중복 확인만)", () => {
    const route = readFileSync("src/app/api/automation/instagram/cardnews/instagram/publish/route.ts", "utf8");
    expect(route.match(/publishPaths\(/g)).toHaveLength(1);
  });
});
