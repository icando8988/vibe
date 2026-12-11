import "server-only";
import { getSettings } from "@/server/publish-hub/service";

export type BlogConnection = { name: string; address: string };

export async function getWordpressConnectionSummary(actorId: string): Promise<BlogConnection | null> {
  const settings = await getSettings({ actorId });
  if (!settings.ok) return null;
  const { wpSiteUrl, wpUsername, wpPasswordSaved } = settings.data;
  return wpSiteUrl && wpUsername && wpPasswordSaved ? { name: wpUsername, address: wpSiteUrl } : null;
}
