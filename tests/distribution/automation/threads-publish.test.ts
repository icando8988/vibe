import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  blockOf,
  getThreadsPublishState,
  PUBLISH_MAX_ATTEMPTS,
  publishThreadsNow,
  type PublishDeps,
} from "@/server/distribution/automation/threads/publish-core";
import type { ContentDetailDto } from "@/server/distribution/dto";
import type { JobDto } from "@/server/distribution/jobs-dto";
import type { ThreadsLiveResult } from "@/server/distribution/live/threads-worker";
import type { LiveControl } from "@/server/distribution/runtime-controls";

const CONTENT = "11111111-1111-4111-8111-111111111111";
const REV = "22222222-2222-4222-8222-222222222222";
const OLD_REV = "33333333-3333-4333-8333-333333333333";
const JOB = "44444444-4444-4444-8444-444444444444";
const OTHER_JOB = "55555555-5555-4555-8555-555555555555";

const control = (scope: LiveControl["scope"], on: boolean): LiveControl =>
  ({ scope, liveEnabled: on, version: 1, reason: "r", updatedBy: null, updatedAt: "2026-12-04T00:00:00Z" }) as LiveControl;

function content(body = "오늘의 글", over: Partial<{ channel: "threads" | "instagram"; revId: string; archived: boolean }> = {}): ContentDetailDto {
  const draft = {
    id: "d",
    channel: over.channel ?? "threads",
    archived: over.archived ?? false,
    currentRevisionNo: 1,
    revision: { id: over.revId ?? REV, body },
    basedOnLatest: true,
    approval: {},
  };
  return { id: CONTENT, drafts: { [draft.channel]: draft } } as unknown as ContentDetailDto;
}

const job = (status: string, over: Partial<JobDto> = {}): JobDto =>
  ({ id: JOB, channel: "threads", mode: "live", rawStatus: status, status, holdReason: null, externalUrl: null, lastErrorCode: null, createdAt: "2026-12-04T01:00:00Z", ...over }) as JobDto;

let rpc: ReturnType<typeof vi.fn<(fn: string, params: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>>;
let runWorker: ReturnType<typeof vi.fn<() => Promise<ThreadsLiveResult>>>;
let deps: PublishDeps;
let appOn = true;
let controls: LiveControl[] = [];

const form = (o: Record<string, string>) => ({ get: (k: string) => (k in o ? o[k] : null) });
const ok = { contentId: CONTENT, draftRevisionId: REV, confirmPublish: "on" };

beforeEach(() => {
  appOn = true;
  controls = [control("global", true), control("threads", true), control("instagram", false)];
  rpc = vi.fn().mockResolvedValue({ data: JOB, error: null });
  runWorker = vi.fn().mockResolvedValue({ status: "published", jobId: JOB, postId: "1", permalink: "https://www.threads.net/@a/post/x", urlConfirmed: true } satisfies ThreadsLiveResult);
  deps = {
    resolveActor: async () => ({ ok: true, actorId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }) as never,
    getClient: () => ({ rpc }),
    appSwitchOn: () => appOn,
    storageReady: () => true,
    readControls: async () => ({ status: "ok", data: controls }),
    readContent: vi.fn().mockResolvedValue({ status: "ok", data: content() }),
    listJobs: vi.fn().mockResolvedValue({ status: "ok", data: [] }),
    runWorker,
  };
});

describe("지금 발행", () => {
  it("모두 열려 있으면 실게시 작업 1건(시도 1번, 재게시 허용 없음)을 만들고 실행기 1회, 이 작업이 게시되면 publish_done", async () => {
    expect(await publishThreadsNow(deps, form(ok))).toEqual({ notice: "publish_done", jobId: JOB });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("distribution_create_job", {
      p_actor_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      p_draft_revision_id: REV,
      p_mode: "live",
      p_scheduled_at: null,
      p_schedule_tz: null,
      p_max_attempts: PUBLISH_MAX_ATTEMPTS,
      p_allow_republish: false,
    });
    expect(runWorker).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["앱 스위치", () => { appOn = false; }],
    ["전역 스위치", () => { controls = [control("global", false), control("threads", true)]; }],
    ["Threads 스위치", () => { controls = [control("global", true), control("threads", false)]; }],
    ["저장소", () => { deps.storageReady = () => false; }],
    ["스위치 행 없음", () => { controls = []; }],
  ])("%s가 닫혀 있으면 publish_off, 작업 생성 0, 실행기 0, 본문 읽기 0", async (_n, close) => {
    close();
    expect((await publishThreadsNow(deps, form(ok))).notice).toBe("publish_off");
    expect(rpc).not.toHaveBeenCalled();
    expect(runWorker).not.toHaveBeenCalled();
    expect(deps.readContent).not.toHaveBeenCalled();
  });

  it("비관리자는 publish_denied, 스위치 읽기 거절도 denied, 스위치 읽기 오류는 publish_error", async () => {
    const d1 = { ...deps, resolveActor: async () => ({ ok: false, reason: "not_admin" }) as never };
    expect((await publishThreadsNow(d1, form(ok))).notice).toBe("publish_denied");
    const d2 = { ...deps, readControls: async () => ({ status: "denied", reason: "not_admin" }) as never };
    expect((await publishThreadsNow(d2, form(ok))).notice).toBe("publish_denied");
    const d3 = { ...deps, readControls: async () => { throw new Error("x"); } };
    expect((await publishThreadsNow(d3, form(ok))).notice).toBe("publish_error");
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    [{ confirmPublish: "" }],
    [{ contentId: "x" }],
    [{ draftRevisionId: "nope" }],
  ])("입력 %o는 publish_invalid, 작업 0", async (o) => {
    expect((await publishThreadsNow(deps, form({ ...ok, ...o }))).notice).toBe("publish_invalid");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("Threads 초안이 아니거나 현재 판이 아니거나 보관된 초안이면 publish_not_approved, 작업 0", async () => {
    for (const c of [content("글", { channel: "instagram" }), content("글", { revId: OLD_REV }), content("글", { archived: true })]) {
      (deps.readContent as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ status: "ok", data: c });
      expect((await publishThreadsNow(deps, form(ok))).notice).toBe("publish_not_approved");
    }
    (deps.readContent as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ status: "ok", data: null });
    expect((await publishThreadsNow(deps, form(ok))).notice).toBe("publish_invalid");
    (deps.readContent as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ status: "error" });
    expect((await publishThreadsNow(deps, form(ok))).notice).toBe("publish_error");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("본문 500자 초과, 빈 본문, 금지 제어 문자는 publish_text_invalid, 작업 0. 정확히 500자는 통과", async () => {
    for (const body of ["가".repeat(501), "   ", `a${String.fromCharCode(1)}b`]) {
      (deps.readContent as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ status: "ok", data: content(body) });
      expect((await publishThreadsNow(deps, form(ok))).notice).toBe("publish_text_invalid");
    }
    expect(rpc).not.toHaveBeenCalled();
    (deps.readContent as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ status: "ok", data: content("가".repeat(500)) });
    expect((await publishThreadsNow(deps, form(ok))).notice).toBe("publish_done");
  });

  it.each([
    ["LIVE_GATE_CLOSED", "publish_off"],
    ["DUPLICATE: open job exists", "publish_already_queued"],
    ["REPUBLISH_CONFIRMATION_REQUIRED: x", "publish_already_queued"],
    ["NOT_APPROVED: x", "publish_not_approved"],
    ["STALE_CONTENT_VERSION: x", "publish_not_approved"],
    ["NOT_LATEST: x", "publish_not_approved"],
    ["SOMETHING_ELSE: x", "publish_error"],
  ])("작업 생성 오류 %s는 %s, 실행기 0", async (message, notice) => {
    rpc.mockResolvedValueOnce({ data: null, error: { message, code: "P0001" } });
    expect(await publishThreadsNow(deps, form(ok))).toEqual({ notice, jobId: null });
    expect(runWorker).not.toHaveBeenCalled();
  });

  it("작업 생성 응답이 uuid가 아니면 publish_error, 열린 작업 중복(23505)은 publish_already_queued", async () => {
    rpc.mockResolvedValueOnce({ data: "x", error: null });
    expect((await publishThreadsNow(deps, form(ok))).notice).toBe("publish_error");
    rpc.mockResolvedValueOnce({ data: null, error: { message: "dup", code: "23505" } });
    expect((await publishThreadsNow(deps, form(ok))).notice).toBe("publish_already_queued");
    expect(runWorker).not.toHaveBeenCalled();
  });

  it.each<[ThreadsLiveResult, string]>([
    [{ status: "failed", jobId: JOB, code: "THREADS_REJECTED", stage: "publish" }, "publish_failed"],
    [{ status: "cancelled", jobId: JOB, stage: "context" }, "publish_cancelled"],
    [{ status: "unknown", jobId: JOB, code: "x" }, "publish_unknown"],
    [{ status: "uncertain", jobId: JOB, stage: "complete", postId: "1", lateEvidence: "recorded" }, "publish_unknown"],
    [{ status: "interrupted", jobId: JOB, stage: "publish", error: null }, "publish_unknown"],
    [{ status: "evidence_conflict", jobId: JOB, postId: "1" }, "publish_unknown"],
    [{ status: "published", jobId: OTHER_JOB, postId: "1", permalink: null, urlConfirmed: false }, "publish_queued"],
    [{ status: "idle" }, "publish_queued"],
    [{ status: "disabled" }, "publish_queued"],
  ])("실행 결과 %o는 %s(작업 id는 함께 돌려줌)", async (result, notice) => {
    runWorker.mockResolvedValueOnce(result);
    expect(await publishThreadsNow(deps, form(ok))).toEqual({ notice, jobId: JOB });
  });

  it("실행기 예외는 게시 여부를 단정하지 않고 publish_unknown", async () => {
    runWorker.mockRejectedValueOnce(new Error("boom"));
    expect(await publishThreadsNow(deps, form(ok))).toEqual({ notice: "publish_unknown", jobId: JOB });
  });
});

describe("화면용 발행 상태", () => {
  it("모두 열려 있고 작업이 없으면 발행 가능", async () => {
    expect(await getThreadsPublishState(deps, CONTENT)).toEqual({ status: "ok", enabled: true, off: [], latestJob: null, block: null, canPublish: true });
  });

  it("꺼져 있으면 이유 목록과 block off, 발행 불가", async () => {
    appOn = false;
    controls = [control("global", false)];
    deps.storageReady = () => false;
    const s = await getThreadsPublishState(deps);
    expect(s).toMatchObject({ status: "ok", enabled: false, off: ["app_switch", "global_switch", "threads_switch", "storage"], block: "off", canPublish: false });
  });

  it("최근 Threads 실게시 작업 상태로 재발행을 막는다(애매 뒤 포함), 다른 채널·모드 작업은 보지 않음", async () => {
    const cases: Array<[JobDto, string | null]> = [
      [job("unknown"), "unknown"],
      [job("dispatching"), "in_progress"],
      [job("scheduled"), "in_progress"],
      [job("scheduled", { holdReason: "live_gate_closed" }), "held"],
      [job("failed", { lastErrorCode: "THREADS_REJECTED" }), "failed"],
      [job("published", { externalUrl: "https://www.threads.net/@a/post/x" }), "published"],
      [job("cancelled"), null],
    ];
    for (const [j, block] of cases) {
      (deps.listJobs as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ status: "ok", data: [j, job("published", { id: OTHER_JOB, channel: "instagram", createdAt: "2026-12-05T00:00:00Z" }), job("dry_run_succeeded", { id: OTHER_JOB, mode: "dry_run", createdAt: "2026-12-05T00:00:00Z" })] });
      const s = await getThreadsPublishState(deps, CONTENT);
      expect(s).toMatchObject({ status: "ok", block, canPublish: block === null, latestJob: { jobId: JOB, status: j.rawStatus } });
    }
  });

  it("가장 최근 작업 기준: 취소된 옛 작업 뒤 애매한 새 작업이면 막음", async () => {
    (deps.listJobs as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      status: "ok",
      data: [job("cancelled", { id: OTHER_JOB, createdAt: "2026-12-04T00:00:00Z" }), job("unknown", { createdAt: "2026-12-04T02:00:00Z" })],
    });
    expect(await getThreadsPublishState(deps, CONTENT)).toMatchObject({ block: "unknown", latestJob: { jobId: JOB } });
  });

  it("비관리자 denied, 콘텐츠 id 형식 오류·작업 읽기 실패는 error", async () => {
    expect(await getThreadsPublishState({ ...deps, resolveActor: async () => ({ ok: false, reason: "x" }) as never })).toEqual({ status: "denied" });
    expect(await getThreadsPublishState(deps, "x")).toEqual({ status: "error" });
    (deps.listJobs as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ status: "error" });
    expect(await getThreadsPublishState(deps, CONTENT)).toEqual({ status: "error" });
  });

  it("blockOf: 꺼짐이 작업 상태보다 앞선다", () => {
    expect(blockOf(false, null)).toBe("off");
    expect(blockOf(false, { jobId: JOB, status: "cancelled", holdReason: null, externalUrl: null, lastErrorCode: null })).toBe("off");
  });
});

describe("돌아갈 화면 주소", () => {
  it("contentId가 uuid면 원고의 쓰레드 초안 화면, 아니면 자동화 화면, 작업 id는 uuid일 때만", async () => {
    const { publishReturnUrl } = await import("@/server/distribution/automation/threads/publish-core");
    expect(publishReturnUrl(CONTENT, "publish_done", JOB)).toBe(`/admin/distribution/contents/${CONTENT}/channels/threads?notice=publish_done&job=${JOB}`);
    expect(publishReturnUrl(CONTENT, "publish_off", null)).toBe(`/admin/distribution/contents/${CONTENT}/channels/threads?notice=publish_off`);
    expect(publishReturnUrl("../x", "publish_invalid", null)).toBe("/admin/automation/threads?notice=publish_invalid");
    expect(publishReturnUrl(null, "publish_done", "not-a-uuid")).toBe("/admin/automation/threads?notice=publish_done");
    expect(publishReturnUrl(CONTENT, "evil" as never, null)).toBe(`/admin/distribution/contents/${CONTENT}/channels/threads?notice=publish_error`);
  });
});
