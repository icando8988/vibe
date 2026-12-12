import type { NextRequest } from "next/server";
import { checkProgramAccessApi } from "@/kits/wp/lib/access";
import { bloggerStatus, listMyBlogs, selectBlog, disconnectBlogger } from "@/kits/wp/lib/googleConnect";
import { PublishError } from "@/kits/wp/lib/publish/types";
import { sameOrigin, noStoreJson as json } from "@/kits/wp/lib/requestGuard";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

function errorView(e: unknown): { status: number; error: string } {
  if (e instanceof PublishError) {
    const status = e.code === "bad_request" ? 400 : e.code === "auth" ? 401 : e.code === "forbidden" ? 403 : e.code === "not_found" ? 404 : 502;
    return { status, error: e.message };
  }
  return { status: 500, error: "연결 중 알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도해 주세요." };
}

/** 연결 상태(토큰 없이) + ?blogs=1 이면 내 블로그 목록 */
export async function GET(req: NextRequest) {
  const access = await checkProgramAccessApi();
  if (!access.allowed) return json({ error: access.error }, access.status);
  const base = await bloggerStatus(access.user.id);
  if (!base.connected || req.nextUrl.searchParams.get("blogs") !== "1") return json(base);
  try {
    return json({ ...base, blogs: await listMyBlogs(access.user.id) });
  } catch (e) {
    const v = errorView(e);
    return json({ ...base, ...v }, v.status);
  }
}

/** 올릴 블로그 고르기 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: "잘못된 요청입니다." }, 403);
  const access = await checkProgramAccessApi();
  if (!access.allowed) return json({ error: access.error }, access.status);
  const body = (await req.json().catch(() => null)) as { blogId?: unknown } | null;
  if (!body || typeof body.blogId !== "string" || !/^\d{1,30}$/.test(body.blogId)) return json({ error: "블로그를 골라 주세요." }, 400);
  try {
    return json({ ok: true, blog: await selectBlog(access.user.id, body.blogId) });
  } catch (e) {
    const v = errorView(e);
    return json(v, v.status);
  }
}

/** 연결 끊기 */
export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: "잘못된 요청입니다." }, 403);
  const access = await checkProgramAccessApi();
  if (!access.allowed) return json({ error: access.error }, access.status);
  const body = (await req.json().catch(() => null)) as { accountId?: unknown } | null;
  if (!body || typeof body.accountId !== "string") return json({ error: "잘못된 요청입니다." }, 400);
  const ok = await disconnectBlogger(access.user.id, body.accountId);
  return ok ? json({ ok: true }) : json({ error: "연결을 찾지 못했습니다." }, 404);
}
