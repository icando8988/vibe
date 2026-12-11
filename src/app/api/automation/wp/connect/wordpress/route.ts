import { checkProgramAccessApi } from "@/kits/wp/lib/access";
import { noStoreJson as json } from "@/kits/wp/lib/requestGuard";
import { loadWordpressConnection, safeFetchImpl } from "@/kits/wp/lib/wordpressConnect";
import { listCategories } from "@/kits/wp/lib/publish/wordpress";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** 게시 화면에 허브 설정으로 조회한 워드프레스 분류만 제공한다. */
export async function GET() {
  const access = await checkProgramAccessApi();
  if (!access.allowed) return json({ error: access.error }, access.status);
  try {
    const connection = await loadWordpressConnection(access.user.id);
    if (!connection) return json({ error: "발행 허브에서 워드프레스를 연결해 주세요." }, 409);
    const categories = await listCategories(connection, { fetchImpl: safeFetchImpl });
    return json({ categories });
  } catch {
    return json({ error: "워드프레스 분류를 불러오지 못했습니다." }, 502);
  }
}
