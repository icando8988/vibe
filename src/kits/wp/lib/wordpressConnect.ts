import "server-only";
import { getSettings, publishHubDeps } from "@/server/publish-hub/service";
import { readWordpressPassword } from "@/server/publish-hub/core";
import { safeFetch, BlockedUrlError } from "./safeFetch";
import { normalizeSiteUrl, type WpConnection } from "./publish/wordpress";
import { PublishError } from "./publish/types";
import type { FetchLike } from "./publish/http";

export async function loadWordpressConnection(actorId: string): Promise<WpConnection | null> {
  const settings = await getSettings({ actorId });
  if (!settings.ok) return null;
  const { wpSiteUrl, wpUsername, wpPasswordSaved } = settings.data;
  if (!wpSiteUrl || !wpUsername || !wpPasswordSaved) return null;
  const password = await readWordpressPassword(publishHubDeps);
  return password ? { siteUrl: normalizeSiteUrl(wpSiteUrl), username: wpUsername, appPassword: password } : null;
}

export function requireOriginalWordpressSite(connection: WpConnection, site: string | null): void {
  if (connection.siteUrl !== site) throw new PublishError("bad_request", "처음 보낸 워드프레스 사이트에서 이 글을 처리해 주세요. 연결 주소가 바뀌었습니다.");
}

export const safeFetchImpl: FetchLike = async (url, init) => {
  try {
    return (await safeFetch(url, init)).response;
  } catch (error) {
    if (error instanceof BlockedUrlError) throw new PublishError("bad_request", `이 주소로는 연결할 수 없습니다: ${error.message}`);
    throw error;
  }
};
