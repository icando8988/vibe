/**
 * 쓰레드 '지금 발행' 칸·판정·원고 화면 연결 시험(Backend 계약 6절, 서버 R2 e4831959, Design msg_5b1b9ad3ed0a).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PUBLISH_NOTICES as SERVER_NOTICES } from "@/server/distribution/automation/threads/publish-core";
import { PUBLISH_NOTICES, blockText, jobHref, offReasonLines, publishNotice, publishPanelMode, type ThreadsPublishState } from "@/components/distribution-console/threads-publish-model";
import { ThreadsPublishPanel } from "@/components/distribution-console/threads-publish-panel";

const JOB = "0b8f2c9e-1d3a-4c5b-9e7f-1234567890ab";
const okState = (p: Partial<Extract<ThreadsPublishState, { status: "ok" }>> = {}): ThreadsPublishState => ({ status: "ok", enabled: true, off: [], latestJob: null, block: null, canPublish: true, ...p });
const job = (status: string, externalUrl: string | null = null) => ({ jobId: JOB, status, holdReason: null, externalUrl, lastErrorCode: null });
const base = { approved: true, draftRevisionId: "rev-1", contentId: "c-1", reviewHref: "/admin/distribution/contents/c-1/channels/threads/review" };
const render = (p: Partial<Parameters<typeof ThreadsPublishPanel>[0]>) => renderToStaticMarkup(createElement(ThreadsPublishPanel, { ...base, state: okState(), ...p }));

describe("발행 판정", () => {
  it("상태 오류 → 꺼짐 → 기존 작업 → 승인 전 → 서버 없음 → 발행 가능", () => {
    expect(publishPanelMode({ status: "error" }, true, true)).toBe("unknown");
    expect(publishPanelMode({ status: "denied" }, true, true)).toBe("unknown");
    expect(publishPanelMode(okState({ enabled: false, off: ["app_switch"], block: "off", canPublish: false }), false, true)).toBe("off");
    for (const b of ["held", "in_progress", "unknown", "failed", "published"] as const) expect(publishPanelMode(okState({ block: b, canPublish: false, latestJob: job("x") }), true, true)).toBe("blocked");
    expect(publishPanelMode(okState({ canPublish: false }), true, true)).toBe("blocked");
    expect(publishPanelMode(okState(), false, true)).toBe("not_approved");
    expect(publishPanelMode(okState(), true, false)).toBe("preparing");
    expect(publishPanelMode(okState(), true, true)).toBe("ready");
  });
  it("꺼짐 이유: 어디서 켜는지 구별, 아는 값만, 중복 한 번, 비면 일반 문장", () => {
    expect(offReasonLines(["app_switch", "threads_switch", "app_switch", "nope"])).toEqual(["서버 설정(배포 환경)에서 Threads 게시가 꺼져 있습니다.", "관리자 게시 스위치에서 Threads 게시가 꺼져 있습니다."]);
    expect(offReasonLines(["storage"])).toEqual(["Threads 계정 연결 정보를 아직 불러올 수 없습니다."]);
    expect(offReasonLines([])).toEqual(["게시 스위치가 열려 있지 않습니다."]);
  });
  it("결과 안내: 서버 허용 목록 12종과 같음, 목록 밖 무시, 취소는 warning", () => {
    expect(Object.keys(PUBLISH_NOTICES).sort()).toEqual([...SERVER_NOTICES].sort());
    for (const bad of ["", "toString", "__proto__", "constructor", "done", undefined, ["publish_done"]]) expect(publishNotice(bad)).toBeNull();
    expect(publishNotice("publish_unknown")).toEqual({ tone: "warning", text: "게시됐는지 확인 중입니다. 다시 누르지 말고 작업 화면에서 확인해 주세요." });
    expect(publishNotice("publish_cancelled")?.tone).toBe("warning");
    expect(publishNotice("publish_invalid")?.text).toBe("“Threads에 실제로 게시합니다” 칸에 체크한 뒤 다시 눌러 주세요.");
    expect(publishNotice("publish_error")?.tone).toBe("error");
  });
  it("작업 주소는 uuid만", () => {
    expect(jobHref(JOB)).toBe(`/admin/distribution/jobs/${JOB}`);
    for (const bad of ["", "../x", "javascript:alert(1)", `${JOB}/x`, undefined, [JOB]]) expect(jobHref(bad)).toBeNull();
    expect(blockText(null)).toContain("작업 화면에서 확인");
  });
});

describe("발행 칸", () => {
  it("꺼져 있으면 단추·양식 없이 '게시 꺼짐'(따로 줄)과 이유, 멈춘 작업 안내", () => {
    const html = render({ state: okState({ enabled: false, off: ["global_switch", "threads_switch"], block: "off", canPublish: false }), action: async () => {} });
    expect(html).toContain("<p><strong>게시 꺼짐</strong></p><p>지금은 Threads에 게시할 수 없습니다.</p>");
    expect(html).toContain("<li>관리자 게시 스위치에서 전체 게시가 꺼져 있습니다.</li><li>관리자 게시 스위치에서 Threads 게시가 꺼져 있습니다.</li>");
    expect(html).toContain("게시가 꺼진 동안 멈춘 작업은 작업 화면에서 취소한 뒤 다시 발행해 주세요.");
    expect(html).not.toMatch(/<button|<form|disabled/);
  });
  it("확인 중 작업이 있으면 단추 숨기고 작업 화면 링크", () => {
    const html = render({ state: okState({ block: "unknown", canPublish: false, latestJob: job("unknown") }), action: async () => {} });
    expect(html).toContain("게시됐는지 확인 중인 작업이 있습니다. 다시 발행하지 말고 작업 화면에서 확인해 주세요.");
    expect(html).toContain(`href="/admin/distribution/jobs/${JOB}"`);
    expect(html).not.toMatch(/<button|<form/);
  });
  it("게시됨이면 https 게시 주소만 새 창 링크, 아니면 링크 없음", () => {
    const ok = render({ state: okState({ block: "published", canPublish: false, latestJob: job("published", "https://www.threads.net/@a/post/1") }), action: async () => {} });
    expect(ok).toContain('href="https://www.threads.net/@a/post/1" target="_blank" rel="noopener noreferrer"');
    expect(ok).toContain("(새 창에서 열림)");
    const bad = render({ state: okState({ block: "published", canPublish: false, latestJob: job("published", "javascript:alert(1)") }) });
    expect(bad).not.toContain("javascript:");
    expect(bad).not.toContain("게시한 글 보기");
  });
  it("켜져 있고 승인됐으면 확인 칸(필수)·숨김 값 둘·단추", () => {
    const html = render({ action: async () => {} });
    expect(html).toContain('<input type="hidden" name="draftRevisionId" value="rev-1"/>');
    expect(html).toContain('<input type="hidden" name="contentId" value="c-1"/>');
    expect(html).toContain('<label class="ds-confirm-check"><input type="checkbox" required="" name="confirmPublish"/><span>Threads에 실제로 게시합니다. 게시한 글은 이 화면에서 되돌릴 수 없습니다.</span></label>');
    expect(html).toContain('<button type="submit" class="ds-button ds-button--primary">지금 발행</button>');
    expect(html).toContain("결과가 확실하지 않으면 다시 누르지 말고 작업 화면에서 확인해 주세요.");
  });
  it("승인 전이면 단추 없이 승인 검토 링크, 서버 없으면 준비 중, 상태 오류면 확인 실패", () => {
    const na = render({ approved: false, action: async () => {} });
    expect(na).toContain(`href="${base.reviewHref}"`);
    expect(na).not.toMatch(/<button|<form/);
    expect(render({})).toContain("발행 기능은 준비 중입니다.");
    expect(render({ state: { status: "error" } })).toContain("게시 상태를 확인하지 못했습니다.");
  });
});

describe("원고 쓰레드 초안 화면 연결", () => {
  const src = readFileSync(join(process.cwd(), "src/app/admin/distribution/contents/[contentId]/channels/[channel]/page.tsx"), "utf8");
  it("쓰레드 초안이 있을 때만 상태를 읽고, 서버 동작은 쓰기 가능할 때만 넘긴다", () => {
    expect(src).toContain('channel === "threads" && draft?.revision ? await getThreadsPublishState(contentId) : null');
    expect(src).toContain("action={canWrite ? publishThreadsNowAction : undefined}");
    expect(src).toContain('approved={draft.approval.state === "approved" && !draft.archived && draft.basedOnLatest !== false}');
    expect(src).toContain("export const maxDuration = 120;");
  });
  it("결과 안내는 쓰레드 화면에서만, 작업 링크는 uuid만", () => {
    expect(src).toContain('const publishResult = channel === "threads" ? publishNotice(sp.notice) : null;');
    expect(src).toContain("const publishJob = publishResult ? jobHref(sp.job) : null;");
    expect(src).toContain('title="Threads 발행 결과" announce');
  });
});
