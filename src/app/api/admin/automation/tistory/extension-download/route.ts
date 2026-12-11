import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { privateJson } from "@/app/admin/automation/blog/_utils/privateResponse";
import { getViewer } from "@/lib/auth/viewer";

export const dynamic = "force-dynamic";

export async function GET() {
  const viewer = await getViewer();
  if (viewer.kind !== "member" || viewer.approval !== "approved" || !viewer.roles.includes("admin")) {
    return privateJson({ error: "승인된 관리자만 확장을 내려받을 수 있습니다." }, { status: 403 });
  }
  const name = "tistory-auto-blog-extension-latest.zip";
  const zip = await readFile(join(process.cwd(), "extension-downloads", name)).catch(() => null);
  if (!zip) return privateJson({ error: "확장 설치 파일을 찾을 수 없습니다." }, { status: 404 });
  return new Response(new Uint8Array(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
