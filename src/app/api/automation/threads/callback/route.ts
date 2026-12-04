import type { NextRequest } from "next/server";
import { GET as sharedThreadsCallback } from "@/app/api/distribution/oauth/threads/callback/route";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest): Promise<Response> {
  return sharedThreadsCallback(request);
}
