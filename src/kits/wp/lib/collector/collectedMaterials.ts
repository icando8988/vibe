import "server-only";
// 바뀐 점: 표 이름 blog_collected_materials·함수 blog_edit_collected_materials, 남의 글감(없음)은 404·만료는 410으로 나눔,
//          원고 생성 성공 뒤 「사용 완료」 표시를 서버에서 한다(원본은 화면에서 PATCH).
import { randomUUID } from "node:crypto";
import type { BlogViralCandidate } from "./types";
import { sourceBundle, validSource, type SourceBundle } from "./sourceBundle";
import { normalizeSourceMaterial } from "./sourceGrounding";
import { IS_STANDALONE } from "@/kits/wp/lib/deployment";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AdminDb = { from: (table: string) => any; rpc?: (fn: string, args: Record<string, unknown>) => any };

export const MATERIALS_TABLE = "wba_collected_materials";
export const EDIT_FUNCTION = "wba_edit_collected_materials";
/** 이 프로그램에서 모은 글감 표시(공용 표 source_slug) */
export const SOURCE_SLUG = "wordpress-auto";
export const LIST_LIMIT = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export class SourceError extends Error {
  constructor(message: string, public status = 400, public code = "source") { super(message); }
}

/** 30일 자동 삭제 예외 회원(관리자·시험 계정, DB profiles.retention_exempt). 읽지 못하면 false(숨김은 지우는 것이 아니라 안전). */
export async function isRetentionExempt(admin: AdminDb, userId: string): Promise<boolean> {
  if (IS_STANDALONE) return false; // 독립 운영(키트)에는 이 칸이 없다 — 모두 30일
  const { data, error } = await admin.from("profiles").select("retention_exempt").eq("id", userId).maybeSingle();
  return !error && data?.retention_exempt === true;
}

export async function saveCollected(admin: AdminDb, userId: string, candidates: BlogViralCandidate[], now = Date.now()) {
  if (!candidates.length) throw new SourceError("수집한 글감이 없습니다.");
  const rows = candidates.map((candidate, index) => {
    const id = randomUUID();
    const source = sourceBundle(id, userId, candidate, candidate.source_urls || [], now - index);
    const data = { ...candidate, id, created_at: source.collectedAt, source, status: "ready", is_archived: false };
    return { id, user_id: userId, source_slug: SOURCE_SLUG, created_at: source.collectedAt, expires_at: source.expiresAt, candidate: data };
  });
  const { data, error } = await admin.from(MATERIALS_TABLE).insert(rows).select("*");
  if (error || data?.length !== rows.length) throw new SourceError("글감의 서버 저장을 확인하지 못했습니다. 다시 수집하기 전에 목록을 확인해 주세요.", 503, "server");
  return (data as unknown[]).map(publicCandidate);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function publicCandidate(row: any): BlogViralCandidate {
  return { ...row.candidate, id: row.id, created_at: row.created_at, revision: row.updated_at, source_slug: row.source_slug };
}

/** 회원 본인 글감 목록(만료 전, 예외 회원은 만료분도) 최근 500건 */
export async function listCollected(admin: AdminDb, owner: string, now = Date.now()): Promise<BlogViralCandidate[]> {
  let query = admin.from(MATERIALS_TABLE).select("*").eq("user_id", owner);
  if (!(await isRetentionExempt(admin, owner))) query = query.gt("expires_at", new Date(now).toISOString());
  const { data, error } = await query.order("created_at", { ascending: false }).limit(LIST_LIMIT);
  if (error) throw new SourceError("글감 목록을 불러오지 못했습니다.", 503, "server");
  return ((data || []) as unknown[]).map(publicCandidate);
}

/** 글감 하나(원고 만들기용) — 남의 것·없는 것 404, 만료 410. 원문 근거(최대 2,800자 + 편집 요약 400자)를 함께 돌려준다. */
export async function loadCollected(admin: AdminDb, userId: string, id: unknown, now = Date.now()) {
  if (!isUuid(id)) throw new SourceError("서버에 저장한 글감을 다시 선택해 주세요.", 400, "bad_source");
  const { data, error } = await admin.from(MATERIALS_TABLE).select("*").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw new SourceError("글감 원문을 조회하지 못했습니다.", 503, "server");
  if (!data) throw new SourceError("본인의 글감을 찾을 수 없습니다. 글 수집 화면에서 다시 골라 주세요.", 404, "not_found");
  const exempt = Date.parse(data.expires_at) <= now ? await isRetentionExempt(admin, userId) : false;
  if (Date.parse(data.expires_at) <= now && !exempt) throw new SourceError("보관 기간(30일)이 지난 글감입니다. 다시 수집해 주세요.", 410, "expired");
  if (!validSource(data.candidate?.source, userId, exempt ? Date.parse(data.candidate?.source?.collectedAt) + 1 : now)) {
    throw new SourceError("글감 원문을 확인할 수 없습니다. 다시 수집해 주세요.", 410, "expired");
  }
  const candidate = publicCandidate(data);
  const bundle = candidate.source as SourceBundle;
  // 회원이 요약을 길게 고쳐도 원문과 출처가 프롬프트에서 밀려나지 않는다.
  const material = normalizeSourceMaterial(`[수집 시각] ${bundle.collectedAt}\n[출처 주소] ${bundle.kind === "memo" ? "회원이 직접 준 메모(외부 출처 없음)" : bundle.urls.join("\n").slice(0, 600) || "주소 확인 불가"}\n[수집 원문 일부]\n${bundle.text.slice(0, 2800)}\n[편집한 글감 요약 — 별도 사실 근거가 아님]\n${candidate.content.slice(0, 400)}`);
  return { candidate, bundle, material };
}

export type MaterialChange = { id: string; revision: string; delete?: boolean; fields?: { title: string; content: string; category: string; status: "ready" | "used"; is_archived: boolean } };

/** 여러 글감 수정·삭제(한 트랜잭션, 저장 버전이 다르면 전체 취소) */
export async function editCollected(admin: AdminDb, owner: string, changes: MaterialChange[]): Promise<"ok" | "conflict" | "error"> {
  if (!admin.rpc) return "error";
  const { error } = await admin.rpc(EDIT_FUNCTION, { p_owner: owner, p_changes: changes });
  if (error?.code === "P0001") return "conflict";
  return error ? "error" : "ok";
}

/** 원고를 만든 뒤 그 글감을 「사용 완료」로 — 실패해도 원고는 그대로(다른 탭에서 바뀌었으면 건너뜀) */
export async function markCollectedUsed(admin: AdminDb, owner: string, candidate: BlogViralCandidate): Promise<boolean> {
  if (!candidate.revision || candidate.status === "used") return candidate.status === "used";
  const r = await editCollected(admin, owner, [{ id: candidate.id, revision: candidate.revision, fields: {
    title: candidate.title, content: candidate.content, category: candidate.category, status: "used", is_archived: Boolean(candidate.is_archived),
  } }]);
  return r === "ok";
}
