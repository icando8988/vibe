/**
 * 홈 콘텐츠 공개 읽기 — 순수 판정부(계약 BE-HOME-CONTENT-CONTRACT-20261211-CC-BACKEND-01 §2).
 * - DB 함수 public.home_content_public()(anon·authenticated 실행) 한 번만 부른다.
 * - 모양이 맞으면 그 값, 연결 설정 없음·오류·예외·모양 오류면 HOME_CONTENT_DEFAULTS(지금 홈과 같음). 실패를 홈으로 올리지 않는다.
 */
import { HOME_CONTENT_DEFAULTS, parseHomeContent, type HomeContent } from "@/lib/content/home-content";

export const HOME_CONTENT_PUBLIC_RPC = "home_content_public";

export type HomeContentRpcClient = {
  rpc(fn: string, params?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
};

export async function loadHomeContent(getClient: () => HomeContentRpcClient | null): Promise<HomeContent> {
  try {
    const client = getClient();
    if (!client) return HOME_CONTENT_DEFAULTS;
    const { data, error } = await client.rpc(HOME_CONTENT_PUBLIC_RPC);
    if (error) return HOME_CONTENT_DEFAULTS;
    return parseHomeContent(data) ?? HOME_CONTENT_DEFAULTS;
  } catch {
    return HOME_CONTENT_DEFAULTS;
  }
}
