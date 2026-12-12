import "server-only";
import { getSettings } from "@/server/publish-hub/service";
import { loadBloggerAccount } from "./googleConnect";

export type BlogConnection = { name: string; address: string; needsReconnect?: boolean };

export async function getWordpressConnectionSummary(actorId: string): Promise<BlogConnection | null> {
  const settings = await getSettings({ actorId });
  if (!settings.ok) return null;
  const { wpSiteUrl, wpUsername, wpPasswordSaved } = settings.data;
  return wpSiteUrl && wpUsername && wpPasswordSaved ? { name: wpUsername, address: wpSiteUrl } : null;
}

/** 구글 블로그 연결 요약(토큰 없음). 키트 원본 listConnections의 blogger 줄과 같은 뜻: 블로그 이름·주소, 없으면 구글 계정. */
export async function getBloggerConnectionSummary(actorId: string): Promise<BlogConnection | null> {
  const a = await loadBloggerAccount(actorId);
  if (!a) return null;
  const pick = (k: string) => (typeof a.settings[k] === "string" ? (a.settings[k] as string) : "");
  return { name: pick("blog_name") || a.label || "", address: pick("blog_url"), needsReconnect: a.needsReconnect };
}
