import "server-only";
// 목록 전체를 한 번에 저장한다(순서·이름 변경·삭제 포함). 서버 키라 user_id 조건 필수.
import type { AdminDb } from "./collectedMaterials";

export const CATEGORIES_TABLE = "wba_content_categories"; // 블로그 4개 프로그램 공용 분류(루트 migrations 0079)
const MAX_CATEGORIES = 100;

export type CategoryResult = { status: number; body: Record<string, unknown> };

export async function listCategories(admin: AdminDb, userId: string): Promise<CategoryResult> {
  const { data, error } = await admin.from(CATEGORIES_TABLE).select("id, name, slug, sort_order").eq("user_id", userId).order("sort_order", { ascending: true });
  if (error) return { status: 500, body: { error: "분류 목록을 불러오지 못했습니다." } };
  return { status: 200, body: { categories: data || [] } };
}

export async function saveCategories(admin: AdminDb, userId: string, rawBody: unknown, now = Date.now()): Promise<CategoryResult> {
  const body = rawBody as { categories?: unknown } | null;
  if (!Array.isArray(body?.categories) || body.categories.length > MAX_CATEGORIES) {
    return { status: 400, body: { error: "분류 목록 형식이 올바르지 않습니다." } };
  }
  const seen = new Set<string>();
  const rows: Record<string, unknown>[] = [];
  for (const [index, raw] of (body.categories as unknown[]).entries()) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim().slice(0, 80) : "";
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 60) : "";
    if (!id || !name || seen.has(id)) return { status: 400, body: { error: "분류 id와 이름을 확인해 주세요." } };
    seen.add(id);
    rows.push({
      user_id: userId,
      id,
      name,
      slug: typeof item.slug === "string" ? item.slug.slice(0, 80) : "",
      sort_order: Number.isFinite(item.sort_order) ? Math.trunc(item.sort_order as number) : index + 1,
      updated_at: new Date(now).toISOString(),
    });
  }

  if (rows.length > 0) {
    const { error } = await admin.from(CATEGORIES_TABLE).upsert(rows, { onConflict: "user_id,id" });
    if (error) return { status: 500, body: { error: "분류를 저장하지 못했습니다." } };
  }
  // 화면에서 지운 분류만 삭제한다(본인 행 중 이번 목록에 없는 것). 목록을 읽어 비교해 따옴표 이스케이프 문제를 피한다.
  const { data: existing, error: listErr } = await admin.from(CATEGORIES_TABLE).select("id").eq("user_id", userId);
  if (listErr) return { status: 500, body: { error: "분류를 저장하지 못했습니다." } };
  const stale = ((existing || []) as { id: string }[]).map((r) => r.id).filter((id) => !seen.has(id));
  if (stale.length > 0) {
    const { error: delErr } = await admin.from(CATEGORIES_TABLE).delete().eq("user_id", userId).in("id", stale);
    if (delErr) return { status: 500, body: { error: "지운 분류를 정리하지 못했습니다." } };
  }
  return { status: 200, body: { success: true, count: rows.length } };
}
