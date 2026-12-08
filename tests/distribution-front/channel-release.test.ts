/**
 * FE-CHANNEL-RELEASE-034 — 세 채널 통합 동선·안내 회귀(서버 렌더 문자열·정적 경로 검사, 브라우저 실측 아님).
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }), usePathname: () => "/admin/distribution" }));

const { CHANNEL_INFO, CHANNELS } = await import("@/components/distribution-console/readiness");
const states = await import("@/components/distribution-console/states");
const { ChannelCards, IdLine } = states;
const { ConsoleShell } = await import("@/components/distribution-console/console-shell");
type ShellProps = ComponentProps<typeof ConsoleShell>; // children은 createElement 세 번째 인자로 전달

const root = process.cwd();
const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe("채널 안내가 현재 구현과 일치", () => {
  it("Blog=수동+증거, Threads=연결·모의 실행·지금 발행(예약 없음), Instagram은 화면 채널에서 뺌(12-06), 화면 글에 'gate' 없음", () => {
    expect(CHANNEL_INFO.blog.summary).toContain("수동 게시 작업");
    expect(CHANNEL_INFO.blog.summary).toContain("게시 증거");
    expect(CHANNEL_INFO.blog.blocked).not.toContain("연결되지 않았습니다");
    expect(CHANNEL_INFO.threads.summary).toContain("계정을 연결");
    expect(CHANNEL_INFO.threads.summary).toContain("모의 실행 작업");
    expect(CHANNEL_INFO.threads.blocked).toContain("예약 자동 게시는 없습니다.");
    expect(CHANNEL_INFO.threads.blocked).toContain("원고 화면의 ‘지금 발행’으로 보낼 때만 일어나며, 게시 스위치·서버 설정·계정 연결 정보가 모두 준비돼야 합니다.");
    expect(CHANNEL_INFO.threads.methodTag).toBe("계정 연결 · 모의 실행 · 지금 발행");
    // 034 정정: 모의 실행은 작업 상세에서 관리자가 수동 실행 가능(runDryRunAction → runThreadsDryRun 연결과 일치)
    expect(CHANNEL_INFO.threads.blocked).toContain("관리자가 작업 상세에서 직접 실행");
    expect(CHANNEL_INFO.threads.blocked).not.toMatch(/모의 실행 작업도 아직 실행되지 않습니다|실행되지 않습니다/);
    const jobActions = readFileSync(join(root, "src", "app", "admin", "distribution", "jobs", "actions.ts"), "utf8");
    expect(jobActions).toMatch(/export async function runDryRunAction[\s\S]*runThreadsDryRun\(/);
    const jobPage = readFileSync(join(root, "src", "app", "admin", "distribution", "jobs", "[jobId]", "page.tsx"), "utf8");
    expect(jobPage).toContain("<ActionForm action={runDryRunAction}");
    // 034 정정2: 실행 준비 화면도 같은 경로(대기 작업 생성 → 작업 상세 버튼으로 수동 실행)를 안내, OAuth·토큰 미구현 단정 없음
    const prep = readFileSync(join(root, "src", "app", "admin", "distribution", "contents", "[contentId]", "prepare", "page.tsx"), "utf8");
    expect(prep).toContain("작업 상세의 '모의 실행' 버튼으로 관리자가 직접 실행");
    expect(prep).toContain("자동 실행기(스케줄러)는 없");
    expect(prep).toContain("실제 게시는 이 화면이 아니라 원고 화면의 ‘지금 발행’으로 하며");
    expect(prep).not.toMatch(/live gate|게시 실행기가 없고/);
    expect(prep).not.toMatch(/실행기\(워커·스케줄러\)가 아직 없어 실행되지 않으며|계정 연결\(OAuth\)·토큰 저장·live gate가 준비되지 않아/);
    expect(prep).toContain('href={`/admin/distribution/jobs/${openThreadsDry.id}`}');
    // 12-06 주인님 "인스타그램 방식 연동은 사용안하니 삭제처리해줘": 콘텐츠 배포 화면 채널은 블로그·Threads 둘(인스타는 키트가 맡음)
    expect([...CHANNELS]).toEqual(["blog", "threads"]);
    expect(Object.keys(CHANNEL_INFO).sort()).toEqual(["blog", "threads"]);
    // 어떤 채널도 실제 게시 가능·연결 완료를 말하지 않는다
    for (const c of CHANNELS) {
      const all = `${CHANNEL_INFO[c].summary} ${CHANNEL_INFO[c].blocked} ${CHANNEL_INFO[c].methodTag}`;
      expect(all).not.toMatch(/게시할 수 있습니다|자동 게시됩니다|연결 완료/);
      expect(all).not.toMatch(/gate|게이트/i);
    }
  });

  it("연결 화면(완료 안내 포함): 'gate' 글자·옛 '실행기' 설명 없음(Tester 네 번째 묶음 회귀, Instagram 화면은 12-06 삭제)", () => {
    for (const ch of ["threads"]) {
      const src = readFileSync(join(root, "src", "app", "admin", "distribution", "connections", ch, "page.tsx"), "utf8");
      const strings = src
        .split("\n")
        .filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l))
        .join("\n");
      expect(strings).not.toMatch(/live gate|실행기/);
    }
  });

  it("Design G1: 블로그 확장 안내 제목은 가운뎃점 없이 쉼표(184~284px 점 줄머리 방지, 공용 StatusNotice 제목은 글자만 받음)", () => {
    const src = readFileSync(join(root, "src", "app", "admin", "distribution", "connections", "blog-extension", "page.tsx"), "utf8");
    expect(src).toContain('title="이 화면은 게시하지 않음, 토큰 관리는 서버 준비 시 실제 동작"');
  });

  it("채널 카드 렌더: 두 채널(블로그·Threads)·막힌 이유 표시, Instagram 없음", () => {
    const out = html(createElement(ChannelCards));
    for (const c of CHANNELS) expect(out).toContain(CHANNEL_INFO[c].label);
    expect(out).not.toContain("Instagram");
    expect(out).toContain("현재 막힌 이유");
  });

  it("콘솔 기본 안내: 구 '입력·버튼 동작 안 함' 문구 없음, 지금 발행 뒤 실제 동작 기준 채널별 범위, 'gate' 낱말 없음, 화면별 gateNotice는 그대로 우선", () => {
    const out = html(createElement(ConsoleShell, { section: "overview", title: "t" } as unknown as ShellProps, createElement("p", null, "body")));
    expect(out).not.toContain("동작하지 않으며");
    expect(out).not.toMatch(/gate/i);
    expect(out).not.toContain("자동 게시는 열려 있지 않습니다");
    // Design msg_a752b72419b3: 제목은 안내 내용 그대로, 첫 줄 아래 채널별 세 줄, 증거는 '게시한 주소(증거)'
    expect(out).toContain('<strong class="ds-notice-title">지금 쓸 수 있는 게시 방법</strong>');
    expect(out).toContain("<p>예약 자동 게시는 아직 없습니다.</p><ul><li>Blog: 사람이 외부에서 게시하고, 게시한 주소(증거)를 기록합니다.</li><li>Threads: 승인된 초안을 원고 화면의 ‘지금 발행’ 단추로 실제 게시에 보냅니다.");
    expect(out).toContain("모두 준비돼야 실제로 올라갑니다.</li></ul>");
    expect(out).not.toContain("<li>Instagram");
    expect((out.slice(out.indexOf("ds-notice--info")).split("</ul>")[0] ?? "").match(/<li>/g)).toHaveLength(2);
    expect(out).toContain('href="/admin/distribution/controls">게시 스위치에서 지금 상태 보기</a>');
    // 상태를 넘기지 않은 화면은 위 줄 '실제 게시' 상태를 짐작해 적지 않는다
    expect(out).not.toContain("dc-status-chip");
    const custom = html(createElement(ConsoleShell, { section: "media", title: "t", gateNotice: createElement("p", null, "CUSTOM-GATE") } as unknown as ShellProps, null));
    expect(custom).toContain("CUSTOM-GATE");
    expect(custom).not.toContain("지금 쓸 수 있는 게시 방법");
  });

  it("연결 화면 채널 카드에는 미검증 표가 없다(12-06 주인님 '실제 동작하는것 아니면 필요없는 기능이야 삭제해')", () => {
    const page = readFileSync(join(root, "src", "app", "admin", "distribution", "connections", "page.tsx"), "utf8");
    expect(page).not.toMatch(/<(ModeTable|CapabilityTable)\b/);
    expect(page).not.toContain("기능 준비도는");
    // 남기는 것: 연결 상태·계정·마지막 확인, 실제로 쓰는 링크
    for (const s of ["<dt>연결 상태</dt>", "<dt>계정</dt>", "<dt>마지막 확인</dt>", 'href="/admin/distribution/connections/blog-extension"', 'href="/admin/distribution/connections/threads"']) expect(page).toContain(s);
    expect("CapabilityTable" in states).toBe(false);
    const readiness = readFileSync(join(root, "src", "components", "distribution-console", "readiness.ts"), "utf8");
    for (const gone of ["CAPABILITY_FEATURES", "CAPABILITY_LABEL", "currentCapabilities"]) expect(readiness).not.toContain(`export ${gone === "currentCapabilities" ? "function" : "const"} ${gone}`);
  });

  it("채널 초안 화면에도 '실행 방식' 표가 없다(12-06 같은 원칙), 표 부품·표 전용 값도 남기지 않는다", () => {
    const draft = readFileSync(join(root, "src", "app", "admin", "distribution", "contents", "[contentId]", "channels", "[channel]", "page.tsx"), "utf8");
    expect(draft).not.toMatch(/<ModeTable\b/);
    expect(draft).not.toContain('id="draft-modes"');
    expect(draft).not.toContain(">실행 방식</h2>");
    expect("ModeTable" in states).toBe(false);
    const readiness = readFileSync(join(root, "src", "components", "distribution-console", "readiness.ts"), "utf8");
    for (const gone of ["export function modeAvailability", "export const MODE_LABEL", "export type ModeAvailability"]) expect(readiness).not.toContain(gone);
    // 화면 쪽 어디에도 남은 사용처가 없다
    const files = (readdirSync(join(root, "src"), { recursive: true }) as string[]).map((f) => f.split(sep).join("/")).filter((f) => /\.tsx?$/.test(f));
    expect(files.filter((f) => /\b(ModeTable|modeAvailability|MODE_LABEL)\b/.test(readFileSync(join(root, "src", f), "utf8")))).toEqual([]);
    // src 전체 훑기: 시험용 DB 시험과 함께 돌면 5초를 넘길 수 있어 아래 링크 시험처럼 20초
  }, 20_000);

  it("IdLine은 조회 미연결을 단정하지 않는다", () => {
    const out = html(createElement(IdLine, { label: "자산 ID", value: "x" }));
    expect(out).not.toContain("조회 경로 미연결");
    expect(out).toContain("아래 조회 결과로 확인");
  });
});

describe("동선: 진입·내부 링크", () => {
  // 소스 전체를 훑는 시험이라 시험 여러 개를 함께 돌리는 부하에서 기본 5초를 넘겨 가끔 실패(단독 약 1초). 검사 내용은 그대로, 이 시험만 제한 시간 20초(2026-12-05, 지휘자 배정 msg_3886e9330f15).
  it("모든 고정 /admin 내부 링크는 실제 page.tsx 경로가 있다(끊긴 링크 없음)", () => {
    const appDir = join(root, "src", "app");
    const routes = new Set(
      walk(appDir)
        .filter((p) => p.endsWith(`${sep}page.tsx`))
        .map((p) => "/" + relative(appDir, p).split(sep).slice(0, -1).join("/"))
        .map((r) => (r === "/" ? "/" : r)),
    );
    const files = [...walk(join(root, "src", "app")), ...walk(join(root, "src", "components"))].filter((p) => /\.(tsx|ts)$/.test(p));
    const hrefs = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(/href=\{?[`"](\/admin[^`"?#]*)/g)) hrefs.add(m[1]!);
    expect(hrefs.size).toBeGreaterThan(5);
    for (const h of hrefs) {
      // 동적 세그먼트(${...})는 [param] 경로로 대응
      const segs = h.split("/").filter(Boolean);
      const ok = [...routes].some((r) => {
        const rs = r.split("/").filter(Boolean);
        return rs.length === segs.length && rs.every((s, i) => s === segs[i] || (/^\[.+\]$/.test(s) && segs[i]!.includes("${")));
      });
      expect(ok, `끊긴 링크: ${h}`).toBe(true);
    }
  }, 20_000);

  // 12-03 Master msg_c0fbbf04a44d: 관리 홈의 콘텐츠 배포 진입 영역을 뺐다. 콘솔은 게시 작업 확인 링크와 주소로만 들어간다.
  it("/me → /admin 진입이 있고, 관리 홈에는 콘텐츠 배포 진입 영역이 없다", () => {
    expect(readFileSync(join(root, "src", "app", "me", "page.tsx"), "utf8")).toContain('href="/admin"');
    const admin = readFileSync(join(root, "src", "app", "admin", "page.tsx"), "utf8");
    expect(admin).not.toContain('href="/admin/distribution"');
    expect(admin).not.toContain("저장·예약·게시는 할 수 없습니다");
    expect(admin).not.toContain("자동 게시·예약은 열려 있지 않습니다");
    // 관리자 권한 승인 화면은 주인님 12-03 결정으로 없앴다
    expect(admin).not.toContain('href="/admin/roles"');
  });

  it("Instagram(12-06 삭제): 연결 화면·링크·초안 이미지 선택이 없고, 연결 관리는 인스타 키트 설정으로 안내", () => {
    const conn = readFileSync(join(root, "src", "app", "admin", "distribution", "connections", "page.tsx"), "utf8");
    expect(conn).not.toContain('href="/admin/distribution/connections/instagram"');
    expect(conn).toContain('href="/admin/automation/instagram/settings"');
    expect(conn).toContain("data-instagram-kit-note");
    const draft = readFileSync(join(root, "src", "app", "admin", "distribution", "contents", "[contentId]", "channels", "[channel]", "page.tsx"), "utf8");
    expect(draft).not.toContain("RevisionMediaSelector");
    expect(draft).not.toContain('"instagram"');
    expect(draft).toContain('<input type="hidden" name="preserveMedia"');
    expect(draft).not.toContain("기능이 준비되면 연결됩니다");
    for (const gone of [
      ["src", "app", "admin", "distribution", "connections", "instagram", "page.tsx"],
      ["src", "app", "admin", "distribution", "connections", "instagram", "actions.ts"],
      ["src", "components", "distribution-console", "revision-media-selector.tsx"],
      ["src", "components", "distribution-console", "revision-media.ts"],
    ]) expect(existsSync(join(root, ...gone)), gone.join("/")).toBe(false);
  });

  it("개요의 작업 영역은 '운영 데이터 미연결'을 단정하지 않고 실제 작업 화면으로 안내", () => {
    const ov = readFileSync(join(root, "src", "app", "admin", "distribution", "page.tsx"), "utf8");
    expect(ov).not.toContain("<NotConnected");
    // 리터럴 href 또는 경로 상수(`const routes = { jobs: "/admin/distribution/jobs" }` + `href={routes.jobs}`) 둘 다 인정한다.
    // (QA-SNS-QUICK-131: 대시보드 개편으로 href가 상수 참조가 됐다. 계약 — 개요에서 작업 목록으로 가는 링크 존재 — 은 같다)
    const literal = ov.includes('href="/admin/distribution/jobs"');
    const routeKey = /\b(\w+)\s*:\s*["']\/admin\/distribution\/jobs["']/.exec(ov)?.[1];
    const viaRoute = routeKey !== undefined && new RegExp(`href=\\{\\s*routes\\.${routeKey}\\s*\\}`).test(ov);
    expect(literal || viaRoute).toBe(true);
  });
});
