/**
 * Strava 웹훅(로그인 없음). GET = 구독 확인(hub.verify_token 대조), POST = 이벤트.
 * 2초 안에 답하려고 삭제만 그 자리에서 DB에 반영하고, 생김·바뀜은 대기열에 넣은 뒤 응답 뒤(after)에 처리한다.
 * 철회(authorized=false)는 서명이 없어 이벤트만으로 지우지 않고, 응답 뒤 바로 Strava에 토큰이 죽었는지 확인한 뒤 지운다.
 */
import { after } from "next/server";
import { WEBHOOK_MAX_BYTES } from "@/server/strava/core";
import { stravaJson } from "@/server/strava/http";
import { processStravaEvents, stravaWebhookGet, stravaWebhookPost, verifyStravaDeauth } from "@/server/strava/service";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** 본문을 한도+1바이트까지만 읽는다(content-length가 없거나 틀려도 큰 본문을 끝까지 읽지 않음). */
async function readCapped(request: Request): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > WEBHOOK_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function GET(request: Request): Promise<Response> {
  const r = stravaWebhookGet(new URL(request.url).searchParams);
  return stravaJson(r.status, r.body);
}

export async function POST(request: Request): Promise<Response> {
  try {
    const len = Number(request.headers.get("content-length") ?? "0");
    if (len > WEBHOOK_MAX_BYTES) return stravaJson(413, { error: "too_large" });
    const raw = await readCapped(request);
    if (raw === null) return stravaJson(413, { error: "too_large" });
    const r = await stravaWebhookPost(raw);
    if (r.queued) after(() => processStravaEvents().catch(() => undefined));
    const athlete = r.verifyDeauth;
    if (athlete) after(() => verifyStravaDeauth(athlete).then(() => undefined, () => undefined));
    return stravaJson(r.status, r.body);
  } catch {
    return stravaJson(500, { error: "retry" });
  }
}
