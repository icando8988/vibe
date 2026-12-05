import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 키트 남은 AIMaster·buylife 글자 정리(IT12master msg_f83be9478a2c). 기능은 그대로, 보이는 글·주소만 사이트 기준으로.
 */
const read = (p: string) => readFileSync(p, "utf8");

describe("인스타 대시보드 미리보기 견본 이름", () => {
  it("buylife_official 대신 중립 견본 이름", () => {
    const s = read("src/app/admin/automation/instagram/dashboard/page.tsx");
    expect(s).not.toContain("buylife_official");
    expect(s).toContain('tracking-tight">my_account</span>');
  });
});

describe("쓰레드 매뉴얼 예약 방식 안내 = 설정 화면 실제 이름·기본값", () => {
  it("AIMaster 기본(Vercel) 문구 없음, 기본은 내 cron-job.org(독립 모드)", async () => {
    const g = read("src/app/admin/automation/threads/guide/page.tsx");
    expect(g).not.toContain("AIMaster");
    expect(g).toContain("기본인 「내 cron-job.org」");
    expect(g).toContain("「관리자 선택: Vercel 예약 호출」");
    // 2026-12-05 쓰레드 원본 대조: 키는 관리자 공용 키 저장소(허용된 차이) — 설정 화면 글('관리자가 연결한 cron-job.org')과 맞춘다.
    expect(g).toContain("「내 cron-job.org」(관리자가 사이트 키 저장소에 연결한 무료 계정)");
    expect(g).toContain("공용 키 저장소에 연결한 Google Gemini API 키로");
    expect(g).not.toMatch(/본인 무료 계정|본인의 Google Gemini/);
    const dep = await import("@/kits/threads/lib/deployment");
    expect(dep.IS_STANDALONE).toBe(true);
    expect(read("src/kits/threads/lib/posts/memberScheduler.ts")).toContain('SCHEDULER_IS_STANDALONE ? "cronjob" : "vercel"');
    expect(read("src/kits/threads/components/settings/SchedulerModePicker.tsx")).toContain('"관리자 선택: Vercel 예약 호출"');
  });
});

describe("블로그 확장 연결: 비관리자는 사이트 안으로", () => {
  it("buylife 주소로 보내지 않고 다른 블로그 화면과 같이 /admin, 비로그인은 로그인 그대로", () => {
    const s = read("src/app/admin/automation/blog/extension-connect/page.tsx");
    expect(s).not.toContain("https://www.buylife.xyz");
    expect(s).toContain("redirect('/admin')");
    expect(s).toContain("if (access.status === 401) redirect(`/login?returnTo=");
    expect(read("src/app/admin/automation/blog/_utils/access.ts")).toContain('redirect("/admin");');
  });
});
