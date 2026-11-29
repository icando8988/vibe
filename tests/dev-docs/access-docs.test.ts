import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DENY_MESSAGE, resolveAccess } from "@/server/dev-docs/access-core";
import { FileStore } from "@/server/dev-docs/file-store";
import { isAllowedDocPath, loadGuideIndex, readGuideDoc } from "@/server/dev-docs/guidelines";
import type { Project } from "@/server/dev-docs/model";
import { claimRequest, createRequest, type Ctx } from "@/server/dev-docs/service";
import { isSafeHref, SafeMarkdown } from "@/components/dev-docs/safe-markdown";

const P = (id: string, members: string[]): Project => ({ id, name: id, roles: [{ id: "admin", label: "관리자", scope: "" }], programs: [], memberIds: members });

describe("접근 판정", () => {
  const list = { ok: true as const, list: [P("vibe", ["a1"]), P("other", ["a2"])] };
  it("비로그인·인증 미설정·일반 사용자는 거절", () => {
    expect(resolveAccess({ kind: "anonymous", reason: "not_signed_in" }, list)).toEqual({ kind: "denied", reason: "unauthenticated" });
    expect(resolveAccess({ kind: "anonymous", reason: "auth_not_configured" }, list)).toEqual({ kind: "denied", reason: "auth_not_configured" });
    expect(resolveAccess({ kind: "member", userId: "a1", approval: "approved", roles: ["member"] }, list)).toEqual({ kind: "denied", reason: "forbidden" });
  });
  it("다른 프로젝트 관리자는 이 프로젝트를 볼 수 없다", () => {
    expect(resolveAccess({ kind: "member", userId: "a2", approval: "approved", roles: ["admin"] }, list, "vibe")).toEqual({ kind: "denied", reason: "not_member" });
    const own = resolveAccess({ kind: "member", userId: "a2", approval: "approved", roles: ["admin"] }, list);
    expect(own.kind === "ok" && own.project.id).toBe("other");
    expect(resolveAccess({ kind: "member", userId: "x", approval: "approved", roles: ["admin"] }, list)).toEqual({ kind: "denied", reason: "not_member" });
  });
  it("승인 전·반려·정지 관리자는 구성원이어도 원본·프로젝트 정보 없이 not_approved로 거절", () => {
    for (const approval of ["pending", "rejected", "suspended"] as const) {
      const v = { kind: "member" as const, userId: "a1", approval, roles: ["member", "admin"] };
      expect(resolveAccess(v, list), approval).toEqual({ kind: "denied", reason: "not_approved" });
      expect(resolveAccess(v, list, "vibe"), approval).toEqual({ kind: "denied", reason: "not_approved" });
      expect(resolveAccess(v, { ok: false, message: "연결 실패" }), approval).toEqual({ kind: "denied", reason: "not_approved" });
    }
    // 승인 상태보다 역할 검사가 먼저다: 승인 전 일반 회원은 forbidden.
    expect(resolveAccess({ kind: "member", userId: "a1", approval: "pending", roles: ["member"] }, list)).toEqual({ kind: "denied", reason: "forbidden" });
    const ok = resolveAccess({ kind: "member", userId: "a1", approval: "approved", roles: ["member", "admin"] }, list, "vibe");
    expect(ok.kind === "ok" && ok.project.id).toBe("vibe");
    expect(DENY_MESSAGE.not_approved).toContain("승인");
  });
  it("원본 오류와 미등록을 구분한다", () => {
    expect(resolveAccess({ kind: "member", userId: "a1", approval: "approved", roles: ["admin"] }, { ok: false, message: "연결 실패" }).kind).toBe("source_error");
    expect(resolveAccess({ kind: "member", userId: "a1", approval: "approved", roles: ["admin"] }, { ok: true, list: [] }).kind).toBe("no_project");
  });
});

describe("지침 원문 경로", () => {
  it("허용 루트 밖·경로 탈출·절대 경로를 거절한다", () => {
    expect(isAllowedDocPath("docs/dev-management/README.md")).toBe(true);
    expect(isAllowedDocPath("AGENTS.md")).toBe(true);
    for (const bad of ["../secret.md", "docs/dev-management/../../.env.md", "/etc/passwd.md", "C:/x.md", "docs\\dev-management\\a.md", ".env", "src/app/page.tsx", "docs/dev-management/a.md\0", "README.md"]) {
      expect(isAllowedDocPath(bad), bad).toBe(false);
    }
  });
  it("저장소 색인을 읽고 문서 버전을 낸다", () => {
    const idx = loadGuideIndex();
    expect(idx.ok).toBe(true);
    if (!idx.ok) return;
    expect(idx.index.entries.find((e) => e.id === "dev-docs-guide")).toBeTruthy();
    const doc = readGuideDoc("docs/dev-management/개발문서관리-운영지침.md");
    expect(doc.ok && doc.hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it("색인이 없으면 빈 목록이 아니라 오류로 알린다", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "devdocs-"));
    const r = loadGuideIndex(tmp);
    expect(r.ok).toBe(false);
    expect(readGuideDoc("docs/dev-management/README.md", tmp).ok).toBe(false);
  });
});

describe("문서 안전 표시", () => {
  it("원시 HTML과 위험한 링크는 실행되지 않는다", () => {
    const md = [
      "# 제목",
      "<script>alert(1)</script>",
      '<img src=x onerror="alert(2)">',
      "[나쁜 링크](javascript:alert(3)) [데이터](data:text/html,hi) [좋은 링크](https://example.com/a)",
      "- **굵게** `코드`",
    ].join("\n");
    const html = renderToStaticMarkup(createElement(SafeMarkdown, { text: md }));
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/href="javascript:/i);
    expect(html).not.toMatch(/href="data:/i);
    expect(html).toContain('href="https://example.com/a"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(isSafeHref("javascript:alert(1)")).toBe(false);
    expect(isSafeHref("/admin")).toBe(false);
  });
});

describe("로컬 파일 원본", () => {
  it("두 프로세스(인스턴스)가 같은 요청을 동시에 맡아도 하나만 반영된다", async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "devdocs-")), "store.json");
    const a = new FileStore(file);
    const b = new FileStore(file);
    await a.commit("vibe", [{ kind: "upsert_project", project: P("vibe", ["a1"]) }]);
    const ctx: Ctx = { store: a, projectId: "vibe", actor: "admin" };
    const req = (await createRequest(ctx, { type: "role_memo", title: "메모", body: "", targetRole: "admin" }, "key-file-0001")).value;
    const res = await Promise.allSettled([
      claimRequest({ store: a, projectId: "vibe", actor: "s1" }, req.id, 1, "key-file-A001"),
      claimRequest({ store: b, projectId: "vibe", actor: "s2" }, req.id, 1, "key-file-B001"),
    ]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const events = await b.listEvents("vibe", "request", req.id);
    expect(events.filter((e) => e.action === "claim")).toHaveLength(1);
  });
  it("원본 파일이 깨졌으면 원본 오류로 알린다", async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "devdocs-")), "store.json");
    fs.writeFileSync(file, "{깨진");
    await expect(new FileStore(file).listProjects()).rejects.toMatchObject({ code: "source_unavailable" });
  });
});
