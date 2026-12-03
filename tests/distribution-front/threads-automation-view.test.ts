import { readFileSync } from "node:fs";
import { join } from "node:path";
/**
 * 쓰레드 자동화 T1(글감 수집) 화면 — 판정·마크업 시험. 계약 BE-THREADS-AUTOMATION-CONTRACT 3절, Design 대응표 1·2절.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { COLLECT_NOTICE_CODES, collectNotice, httpsHref, readinessLines } from "@/app/admin/automation/threads/threads-automation-model";
import { ThreadsAutomationView, type ThreadsAutomationResult } from "@/app/admin/automation/threads/threads-automation-view";
import type { TopicCandidateDto } from "@/server/distribution/topics/types";

const NB = String.fromCharCode(160);
const topic = (o: Partial<TopicCandidateDto>): TopicCandidateDto => ({
  id: "t1", title: "글감 제목", memo: "", sourceUrl: "https://example.com/a", sourceName: "예시 뉴스", category: "건강", sourceDate: null,
  status: "new", convertedContentId: null, convertedAt: null, collectedBy: "u", collectedAt: "2026-12-03T06:15:00Z", rowVersion: 1, updatedAt: "2026-12-03T06:15:00Z", ...o,
});
const ok = (recent: TopicCandidateDto[], r = { openaiKey: false, generationEnabled: false, threadsConnected: false }): ThreadsAutomationResult => ({ status: "ok", readiness: r, recent });
const action = async () => {};
const render = (result: ThreadsAutomationResult, withAction = true, notice: ReturnType<typeof collectNotice> = null) =>
  renderToStaticMarkup(createElement(ThreadsAutomationView, { result, notice, collectAction: withAction ? action : undefined }));
const input = (html: string, attr: string) => html.match(new RegExp(`<input[^>]*${attr}[^>]*>`))?.[0] ?? "";

describe("판정", () => {
  it("준비 상태: 없으면 연결 대기 글과 고칠 곳 링크, AI 꺼짐은 링크 없음", () => {
    const off = readinessLines({ openaiKey: false, generationEnabled: false, threadsConnected: false });
    expect(off.map((l) => [l.fact.tone, l.fixHref])).toEqual([
      ["waiting", "/admin/distribution/connections#key-openai-api-key"],
      ["waiting", null],
      ["waiting", "/admin/distribution/connections/threads"],
    ]);
    const on = readinessLines({ openaiKey: true, generationEnabled: true, threadsConnected: true });
    expect(on.map((l) => [l.fact.text, l.fixHref])).toEqual([["등록됨", null], ["켜짐", null], ["연결됨", null]]);
  });
  it("결과 안내: 계약 8종만, count는 1~10 숫자만", () => {
    expect(COLLECT_NOTICE_CODES).toHaveLength(8);
    for (const c of COLLECT_NOTICE_CODES) expect(collectNotice(c, undefined)).not.toBeNull();
    for (const bad of ["", "done", "toString", "__proto__", undefined, ["collect_done"]]) expect(collectNotice(bad, "3")).toBeNull();
    expect(collectNotice("collect_done", "3")?.text).toContain("새 글감 3건");
    for (const n of ["11", "3abc", "<b>", "-1", undefined]) expect(collectNotice("collect_done", n)?.text).not.toMatch(/\d+건/);
    expect(collectNotice("collect_done", "2", "3")?.text).toBe("새 글감 2건을 아래 목록에 넣었습니다. 이미 모은 출처 3건은 건너뛰었습니다.");
    expect(collectNotice("collect_done", "2", "0")?.text).toBe("새 글감 2건을 아래 목록에 넣었습니다.");
    expect(collectNotice("collect_done", "0", "4")?.text).toBe("새로 넣은 글감은 없습니다. 이미 모은 출처 4건은 건너뛰었습니다.");
    expect(collectNotice("collect_done", "2", "<x>")?.text).toBe("새 글감 2건을 아래 목록에 넣었습니다.");
    expect(collectNotice("collect_blocked", null)?.tone).toBe("error");
  });
  it("출처 링크는 https만", () => {
    expect(httpsHref("https://example.com/a")).toBe("https://example.com/a");
    for (const bad of ["http://example.com", "javascript:alert(1)", "data:text/html,x", "", null, "not a url"]) expect(httpsHref(bad)).toBeNull();
  });
});

describe("화면", () => {
  it("순서: 준비 상태 → 글감 수집 → 사용법 → 최근 모은 글감, 키 입력 칸 없음", () => {
    const html = render(ok([topic({})]));
    const at = ["준비 상태</h2>", "글감 수집</h2>", "<summary>사용법</summary>", "최근 모은 글감</h2>"].map((s) => html.indexOf(s));
    expect(at.every((v) => v > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html).not.toMatch(/type="password"/);
    expect(html).not.toMatch(/name="[a-z_]*(key|secret|token)/i);
  });
  it("수집 양식: 계약 필드 네 개와 제한", () => {
    const html = render(ok([]));
    expect(html.match(/name="sourceType"/g)).toHaveLength(2);
    const url = input(html, 'name="sourceUrl"');
    for (const a of ['type="url"', 'required=""', 'maxLength="2048"', 'pattern="https://.+"', 'aria-describedby="ta-url-help"']) expect(url).toContain(a);
    const count = input(html, 'name="count"');
    for (const a of ['type="number"', 'min="1"', 'max="10"', 'value="5"']) expect(count).toContain(a);
    expect(input(html, 'name="category"')).toContain('maxLength="50"');
    expect(html).toContain("<legend>가져올 곳</legend>");
    // Design T1-2: 단추 뒤 글은 span 하나(그 안에 이름과 회색 설명)
    expect(html).toMatch(/<input type="radio"[^>]* name="sourceType"[^>]*\/><span>[^<]+ <span class="ds-muted">(?:[^<]|<span class="ds-nowrap">[^<]+<\/span>)+\)<\/span><\/span><\/label>/);
    expect(html.match(/<span>[^<]+ <span class="ds-muted">/g)).toHaveLength(2);
    // Design 참고(선택): 가운뎃점 앞 조각을 점과 묶어 점이 줄 맨 앞에 오지 않게
    expect(html).toContain('<span class="ds-nowrap">(기사·</span>');
    expect(html).toContain('<span class="ds-nowrap">내부·</span>');
    // Design T1-3: 사용법 펼침 단추 44px 규칙(ds-state-examples)
    expect(html).toContain('<details class="ds-state-examples"><summary>사용법</summary>');
  });
  it("서버 동작이 없으면 양식 대신 준비 중 글", () => {
    const html = render(ok([]), false);
    expect(html).not.toContain("<form");
    expect(html).toContain("글감 수집은 준비 중입니다.");
  });
  it("빈 목록은 ul 없이 한 문장, 있으면 https 출처만 새 창 링크", () => {
    const empty = render(ok([]));
    expect(empty).toContain("아직 모은 글감이 없습니다.");
    expect(empty).not.toContain('<ul aria-labelledby="ta-recent"');
    const html = render(ok([topic({}), topic({ id: "t2", title: "링크 없음", sourceUrl: "http://plain.example" })]));
    expect(html).toContain('href="https://example.com/a" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain("<strong>링크 없음</strong>");
    expect(html).toContain(`새 글감${NB}· 예시 뉴스${NB}· 건강${NB}· 2026. 12. 03. 15:15 KST`);
  });
  it("조회 실패·권한 없음은 오류 안내만", () => {
    for (const s of ["denied", "error"] as const) {
      const html = render({ status: s });
      expect(html).toContain("ds-notice--error");
      expect(html).not.toContain("<form");
    }
  });
  it("Design T1-1: 글감 후보 링크는 짧은 글만, 설명은 링크 밖 작은 글", () => {
    const src = readFileSync(join(process.cwd(), "src/app/admin/automation/threads/threads-automation-view.tsx"), "utf8");
    expect(src).toContain('<Link className="ds-text-link" href="/admin/distribution/topics">글감 후보 전체 보기</Link>');
    expect(src).toContain('<p className="ds-muted">모은 글감을 고르고 원고로 바꾸는 화면입니다.</p>');
    expect(src).not.toContain("(고르기·원고로 바꾸기)");
  });
  it("결과 안내는 announce(role=status)", () => {
    expect(render(ok([]), true, collectNotice("collect_done", "2"))).toMatch(/role="status"[^]*새 글감 2건/);
  });
});

describe("page 연결(Backend T1 서버 cb68aa34)", () => {
  it("상태 함수·서버 동작·결과 안내(count·dup)를 화면 부품에 넘긴다", async () => {
    const { readFileSync } = await import("node:fs");
    const page = readFileSync("src/app/admin/automation/threads/page.tsx", "utf8");
    expect(page).toContain("getThreadsAutomationStatus()");
    expect(page).toContain("collectNotice(params.notice, params.count, params.dup)");
    expect(page).toContain("collectAction={collectTopicsAction}");
    expect(page).not.toContain("AutomationPreparing");
  });
});
