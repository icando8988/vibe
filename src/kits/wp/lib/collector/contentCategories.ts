// 서버(회원별 DB)가 기준이고 브라우저 저장소는 빠른 캐시다. 워드프레스 카테고리·블로거 라벨이 아니라 이 프로그램 안의 글감 분류.
import { DEFAULT_COLLECTOR_CATEGORIES, type CollectorCategory } from "./types";

export const CONTENT_CATEGORIES_KEY = "wba_collector_categories";
export const CONTENT_CATEGORIES_EVENT = "wba-content-categories-changed";

export function readContentCategories(storage: Pick<Storage, "getItem">): CollectorCategory[] {
  try {
    const raw = storage.getItem(CONTENT_CATEGORIES_KEY);
    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        // 회원이 바꾼 이름·순서·일부러 비운 목록을 그대로 둔다.
        return parsed.filter((item): item is CollectorCategory =>
          item !== null && typeof item === "object" &&
          typeof item.id === "string" && typeof item.name === "string" &&
          item.id.length > 0 && item.name.trim().length > 0
        );
      }
    }
  } catch {
    // 저장소를 못 읽어도 저장된 값을 덮어쓰지 않는다.
  }
  return DEFAULT_COLLECTOR_CATEGORIES.map((item) => ({ ...item }));
}

export function writeContentCategories(storage: Pick<Storage, "setItem">, categories: CollectorCategory[]) {
  storage.setItem(CONTENT_CATEGORIES_KEY, JSON.stringify(categories));
}

// --- 서버 동기화(원본 serverSync.ts의 분류 부분) ---
export const SYNC_DONE_PREFIX = "wba_server_sync_done_"; // 이 브라우저의 로컬 분류를 서버로 합친 뒤 남기는 표시

async function call(url: string, init?: RequestInit): Promise<{ categories?: unknown } | null> {
  if (typeof fetch !== "function") return null;
  try {
    const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function pullCategories(): Promise<CollectorCategory[] | null> {
  const data = await call("/api/automation/wp/content-categories", { cache: "no-store" });
  return Array.isArray(data?.categories) ? (data.categories as CollectorCategory[]) : null;
}

export async function pushCategories(categories: CollectorCategory[]): Promise<boolean> {
  return Boolean(await call("/api/automation/wp/content-categories", { method: "PUT", body: JSON.stringify({ categories }) }));
}

export function mergeCategories(server: CollectorCategory[], local: CollectorCategory[], includeLocalOnly: boolean): CollectorCategory[] {
  if (!includeLocalOnly) return server;
  const ids = new Set(server.map((c) => c.id));
  const names = new Set(server.map((c) => c.name));
  const extra = local.filter((c) => !ids.has(c.id) && !names.has(c.name));
  return [...server, ...extra].map((c, index) => ({ ...c, sort_order: index + 1 }));
}
