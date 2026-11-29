/**
 * 지침 원문 — 저장소 문서를 기준 원본으로 읽는다. 노출 경로는 승인된 색인(docs/dev-management/guidelines-index.json)에
 * 있고 허용된 문서 루트 아래인 파일만이다. 원문 버전은 SHA-256(내용)으로 표시하고 수정안의 기준으로 쓴다.
 * 외부 모듈 import 금지(CLI 직접 실행).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type GuideLevel = "common" | "field" | "program" | "role";
export const GUIDE_LEVEL_LABEL: Record<GuideLevel, string> = { common: "공통", field: "분야", program: "프로그램", role: "역할" };
export const GUIDE_LEVELS: readonly GuideLevel[] = ["common", "field", "program", "role"];

export type GuideEntry = { id: string; title: string; level: GuideLevel; path: string; owner: string; scope: string };
export type GuideIndex = { entries: GuideEntry[] };

/** 화면에 노출할 수 있는 문서 루트(저장소 기준 상대 경로). 색인에 있어도 이 밖이면 거절한다. */
export const ALLOWED_DOC_ROOTS: readonly string[] = [
  "docs/dev-management/",
  "AGENTS.md",
  "CLAUDE.md",
  "harness/",
  "handoff/workspace/.ai/roles/",
  "handoff/workspace/.ai/TEAM_CURRENT.md",
  "handoff/workspace/AI_TEAM_RULES.md",
];
export const INDEX_PATH = "docs/dev-management/guidelines-index.json";
const MAX_BYTES = 512 * 1024;

export function repoRoot(): string {
  return process.env.DEV_DOCS_REPO_ROOT || process.cwd();
}

export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** 상대 경로가 허용 루트 안의 .md/.json 파일인지(순수). 절대 경로·..·역슬래시·널 문자 거절. */
export function isAllowedDocPath(rel: string): boolean {
  if (!rel || rel.includes("\0") || rel.includes("\\") || path.posix.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) return false;
  const norm = path.posix.normalize(rel);
  if (norm !== rel || norm.startsWith("../") || norm.split("/").includes("..")) return false;
  if (!/\.(md|json)$/i.test(norm)) return false;
  return ALLOWED_DOC_ROOTS.some((root) => (root.endsWith("/") ? norm.startsWith(root) : norm === root));
}

export type IndexResult = { ok: true; index: GuideIndex; problems: string[] } | { ok: false; error: string };

/** 색인 읽기. 파일 없음·형식 오류는 빈 목록과 구분되는 오류로 돌려준다. */
export function loadGuideIndex(root = repoRoot()): IndexResult {
  let raw: string;
  try {
    // 배포 묶음 포함은 next.config.ts outputFileTracingIncludes의 색인 목록이 담당한다(동적 경로로 프로젝트 전체가 추적되지 않게 무시 표시).
    raw = fs.readFileSync(/*turbopackIgnore: true*/ path.join(root, INDEX_PATH), "utf8");
  } catch {
    return { ok: false, error: `지침 색인(${INDEX_PATH})을 읽을 수 없습니다.` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "지침 색인 형식이 올바르지 않습니다(JSON)." };
  }
  const list = (parsed as { entries?: unknown }).entries;
  if (!Array.isArray(list)) return { ok: false, error: "지침 색인에 entries 목록이 없습니다." };
  const problems: string[] = [];
  const entries: GuideEntry[] = [];
  for (const e of list as Partial<GuideEntry>[]) {
    if (!e || typeof e.id !== "string" || typeof e.path !== "string" || !GUIDE_LEVELS.includes(e.level as GuideLevel)) {
      problems.push(`형식이 틀린 항목: ${JSON.stringify(e).slice(0, 80)}`);
      continue;
    }
    if (!isAllowedDocPath(e.path)) {
      problems.push(`허용되지 않은 경로라 제외: ${e.path}`);
      continue;
    }
    entries.push({ id: e.id, title: e.title || e.path, level: e.level as GuideLevel, path: e.path, owner: e.owner ?? "", scope: e.scope ?? "" });
  }
  return { ok: true, index: { entries }, problems };
}

export type DocResult = { ok: true; text: string; hash: string; bytes: number } | { ok: false; error: string };

export function readGuideDoc(rel: string, root = repoRoot()): DocResult {
  if (!isAllowedDocPath(rel)) return { ok: false, error: "허용되지 않은 문서 경로입니다." };
  // 아래 동적 경로 접근은 추적에서 뺀다. 화면에 노출할 원문은 next.config.ts의 색인 목록으로만 배포 묶음에 들어간다.
  const abs = path.resolve(/*turbopackIgnore: true*/ root, rel);
  if (!abs.startsWith(path.resolve(/*turbopackIgnore: true*/ root) + path.sep)) return { ok: false, error: "허용되지 않은 문서 경로입니다." };
  try {
    const st = fs.lstatSync(/*turbopackIgnore: true*/ abs);
    if (!st.isFile()) return { ok: false, error: "문서가 일반 파일이 아닙니다." };
    if (st.size > MAX_BYTES) return { ok: false, error: "문서가 너무 커서 화면에 표시하지 않습니다(512KB 초과)." };
    const text = fs.readFileSync(/*turbopackIgnore: true*/ abs, "utf8");
    return { ok: true, text, hash: sha256(text), bytes: st.size };
  } catch {
    return { ok: false, error: `원문을 읽을 수 없습니다: ${rel}` };
  }
}

/** 담당 세션 반영용 쓰기. 허용 경로만, 줄바꿈은 원문 그대로 둔다. */
export function writeGuideDoc(rel: string, text: string, root = repoRoot()): { hash: string } {
  if (!isAllowedDocPath(rel)) throw new Error("허용되지 않은 문서 경로입니다.");
  const abs = path.resolve(/*turbopackIgnore: true*/ root, rel);
  fs.writeFileSync(/*turbopackIgnore: true*/ abs, text, "utf8");
  return { hash: sha256(text) };
}

/** 담당 역할·적용 범위가 빈 항목은 「보강 필요」 */
export function needsCompletion(e: GuideEntry): boolean {
  return !e.owner.trim() || !e.scope.trim();
}
