import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEV_TASKS_VISIBLE_FROM, DEV_TASKS_VISIBLE_FROM_LABEL, summarize, visibleTasks, type Project, type Task } from "@/server/dev-docs/model";

// 2026-12-06 주인님 결정 "가. 새 작업만": 관리자 작업 목록·숫자는 기준 이후 만든 작업만, 옛 기록은 지우지 않는다.

const task = (id: string, createdAt: string, status: Task["status"] = "in_progress"): Task =>
  ({ id, projectId: "vibe", title: id, program: "", role: "CC-BACKEND-01", status, createdAt, updatedAt: createdAt, deploy: "local" }) as unknown as Task;

const project = { id: "vibe", name: "VIBE", roles: [{ id: "CC-BACKEND-01", label: "Backend", scope: "" }], programs: [], memberIds: [] } as unknown as Project;
const src = (p: string) => readFileSync(p, "utf8");

describe("visibleTasks 기준 시각", () => {
  it("기준은 2026-12-06 00:00 한국 시각이고 화면 날짜 글자와 같다", () => {
    expect(DEV_TASKS_VISIBLE_FROM).toBe("2026-12-05T15:00:00.000Z");
    const kst = new Date(Date.parse(DEV_TASKS_VISIBLE_FROM) + 9 * 3_600_000).toISOString();
    expect(kst).toBe("2026-12-06T00:00:00.000Z");
    expect(DEV_TASKS_VISIBLE_FROM_LABEL).toBe(kst.slice(0, 10));
  });

  it("기준 시각과 그 뒤는 보이고, 1밀리초라도 앞이면 숨긴다", () => {
    const list = [
      task("OLD", "2026-12-05T14:59:59.999Z"),
      task("EDGE", "2026-12-05T15:00:00.000Z"),
      task("NEW", "2026-12-06T09:00:00+09:00"),
      task("OLDER", "2026-11-17T00:00:00.000Z"),
    ];
    expect(visibleTasks(list).map((t) => t.id)).toEqual(["EDGE", "NEW"]);
  });

  it("만든 시각이 비었거나 읽을 수 없으면 옛 작업으로 숨긴다", () => {
    expect(visibleTasks([task("EMPTY", ""), task("BAD", "not-a-date"), task("OK", "2026-12-07T00:00:00.000Z")]).map((t) => t.id)).toEqual(["OK"]);
  });

  it("원본 배열을 바꾸지 않는다(기록 보존)", () => {
    const list = [task("OLD", "2026-11-30T00:00:00.000Z"), task("NEW", "2026-12-07T00:00:00.000Z")];
    visibleTasks(list);
    expect(list.map((t) => t.id)).toEqual(["OLD", "NEW"]);
  });

  it("집계는 보이는 작업만 센다", () => {
    const list = [task("OLD", "2026-11-30T00:00:00.000Z", "in_progress"), task("NEW", "2026-12-07T00:00:00.000Z", "planned")];
    const s = summarize(project, visibleTasks(list), [], new Date("2026-12-08T00:00:00.000Z"));
    expect(s.total).toBe(1);
    expect(s.byStatus.in_progress).toBe(0);
    expect(s.byStatus.planned).toBe(1);
    expect(s.byRole.find((r) => r.role === "CC-BACKEND-01")?.current).toEqual([]);
  });
});

describe("화면 배선", () => {
  it("불러오기: 전체 tasks와 보이는 listed, 숨긴 수를 함께 넘긴다", () => {
    const s = src("src/app/admin/dev-docs/_load.tsx");
    expect(s).toContain("const listed = visibleTasks(tasks);");
    expect(s).toContain("hiddenCount: tasks.length - listed.length,");
  });

  it("한눈에 보기: 집계는 listed로, 숨긴 작업 안내 한 줄", () => {
    const s = src("src/app/admin/dev-docs/page.tsx");
    expect(s).toContain("summarize(project, listed, requests, new Date())");
    expect(s).not.toMatch(/summarize\(project, tasks,/);
    expect(s).toContain("{DEV_TASKS_VISIBLE_FROM_LABEL} 이후 만든 작업만 셉니다.");
  });

  it("작업 탭: 목록·건수는 listed, 승인 요청 선행 작업 판정은 전체 tasks", () => {
    const s = src("src/app/admin/dev-docs/_task-tab.tsx");
    expect(s).toContain("filterTasks(listed, {");
    expect(s).toContain("listed.filter((t) => allowed.includes(t.status)).length");
    expect(s).not.toContain("filterTasks(tasks,");
    expect(s.match(/tasks=\{tasks\}/g)?.length).toBe(2);
  });

  it("작업 상세: 옛 작업도 링크로 열리게 전체 tasks에서 찾는다", () => {
    expect(src("src/app/admin/dev-docs/tasks/[id]/page.tsx")).toContain("const task = tasks.find((t) => t.id === id);");
  });
});
