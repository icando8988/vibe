/**
 * 쓰레드 예약 글 「마감 미룸 n/3」 화면 안내(2026-12-09, Claude-master msg_c6f728570a2f, Claude-test R1B 참고 1).
 * 상세: scheduled + 미룸 n≥1일 때만 노란 안내. 목록: 같은 조건에서 「미룸 n/3」.
 * 횟수는 deferral-mark.ts의 deferralCount만 쓴다(화면에 정규식 따로 두지 않음).
 */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deferralMessage, KIT_DEFERRAL_GIVE_UP_MESSAGE } from "@/kits/threads/lib/posts/deferral-mark";

vi.mock("server-only", () => ({}));

let rows: Record<string, unknown>[] = [];
function fakeQuery() {
  const q: Record<string, unknown> = {};
  for (const k of ["select", "eq", "order"]) q[k] = () => q;
  q.maybeSingle = async () => ({ data: rows[0] ?? null, error: null });
  q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok);
  return q;
}
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, useRouter: () => ({ refresh() {} }) }));
vi.mock("@/kits/threads/lib/auth", () => ({ requireUser: async () => ({ id: "u1" }) }));
vi.mock("@/kits/threads/lib/supabase/server", () => ({ createClient: async () => ({ from: () => fakeQuery() }) }));
vi.mock("@/kits/threads/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/kits/threads/lib/threads/memberAccount", () => ({ getThreadsAccountForUser: async () => ({ id: "acc" }) }));
vi.mock("@/kits/threads/lib/posts/memberScheduler", () => ({ memberSchedulerState: async () => ({ state: "running" }) }));
vi.mock("@/kits/threads/components/posts/SchedulePublishingControl", () => ({ SchedulePublishingControl: () => null }));
vi.mock("@/kits/threads/lib/actions/posts", () => ({
  deletePostAction: async () => undefined,
  publishNowAction: async () => undefined,
  retryUnknownPublishAction: async () => undefined,
}));

const NOTICE = (n: number) => `처리가 오래 걸려 다음 예약 실행에 다시 시도합니다(${n}/3). 게시는 아직 보내지 않았습니다.`;
const post = (over: Record<string, unknown>) => ({
  id: "p1", user_id: "u1", content: "본문", status: "scheduled", scheduled_at: "2026-12-09T03:00:00Z",
  created_at: "2026-12-09T02:00:00Z", error_message: null, image_urls: [], video_filename: null, threads_permalink: null, ...over,
});

async function detail(): Promise<string> {
  const { default: Page } = await import("@/app/admin/automation/threads/posts/[id]/page");
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ id: "p1" }) }));
}
async function list(): Promise<string> {
  const { default: Page } = await import("@/app/admin/automation/threads/posts/page");
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
}
const text = (html: string) => html.replace(/<!-- -->/g, "");

describe("쓰레드 예약 글 미룸 안내", () => {
  beforeEach(() => { rows = []; });

  it.each([1, 2, 3])("상세: 예약 글이 %i번 미뤄졌으면 노란 안내와 n/3", async (n) => {
    rows = [post({ error_message: deferralMessage(n) })];
    const html = text(await detail());
    expect(html).toContain(NOTICE(n));
    expect(html).toMatch(/border-amber-300 bg-amber-50[^"]*">처리가 오래 걸려/);
    expect(html).toContain("예약 게시 시각:"); // 파란 예약 상자도 그대로
  });

  it("상세: 미룸 표시 없거나 다른 글이면 안내 없음", async () => {
    for (const error_message of [null, "", "다른 오류", "앞말 [마감 미룸 1/3]"]) {
      rows = [post({ error_message })];
      expect(text(await detail())).not.toContain("다음 예약 실행에 다시 시도합니다");
    }
  });

  it("상세: 예약 글이 아니면(3번 넘어 실패 등) 미룸 안내 없음, 실패 상자가 이어받음", async () => {
    rows = [post({ status: "failed", error_message: KIT_DEFERRAL_GIVE_UP_MESSAGE })];
    let html = text(await detail());
    expect(html).not.toContain("다음 예약 실행에 다시 시도합니다");
    expect(html).toContain("게시 실패 사유");
    rows = [post({ status: "draft", error_message: deferralMessage(2) })];
    html = text(await detail());
    expect(html).not.toContain("다음 예약 실행에 다시 시도합니다");
  });

  it("목록: 미룬 예약 글만 「미룸 n/3」, 메타 줄은 좁은 폭에서 접힘", async () => {
    rows = [
      post({ id: "a", error_message: deferralMessage(2) }),
      post({ id: "b" }),
      post({ id: "c", status: "draft", error_message: deferralMessage(1) }),
    ];
    const html = text(await list());
    expect(html.match(/미룸 \d\/3/g)).toEqual(["미룸 2/3"]);
    expect(html).toMatch(/<span class="rounded bg-amber-100 px-1\.5 py-0\.5 text-amber-800">미룸 2\/3<\/span>/);
    expect(html).toContain('class="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-500"');
  });

  it("화면에 미룸 정규식을 따로 두지 않는다", () => {
    for (const f of ["src/app/admin/automation/threads/posts/[id]/page.tsx", "src/app/admin/automation/threads/posts/page.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src).toContain('from "@/kits/threads/lib/posts/deferral-mark"');
      expect(src).not.toContain("마감 미룸");
    }
  });
});
