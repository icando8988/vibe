/**
 * 최신콘텐츠 읽기 진입점 — BE-LATEST-CONTENT-CONTRACT-20261211. server-only.
 * service_role로 DB 함수 public.latest_content_candidates(p_channel, p_limit)만 부른다(채널마다 따로, 쓰기 없음).
 * 허브 표는 service_role도 직접 읽을 수 없어서 함수가 공개 후보 칸만 돌려준다. 판정은 latest-content-core.ts.
 * R4(2026-12-12, 주인님 결정 "포스팅 완료되면 자동 노출이 기본"): 발행 확인 글은 자동 노출이라 isApproved는 늘 true.
 *   관리자가 노출 중지한 글은 DB 함수(migration 20261212100000)가 정렬·상한 앞에서 이미 뺀다.
 */
import "server-only";
import { createSupabaseServiceClient } from "@/lib/supabase/admin";
import { latestContentUnavailable, type LatestContentData } from "@/lib/content/latest-content";
import { loadLatestContent, type ChannelRead, type LatestContentDeps } from "./latest-content-core";

function deps(): LatestContentDeps {
  const client = createSupabaseServiceClient();
  if (!client) return { readChannel: null };
  return {
    isApproved: () => true,
    async readChannel(channel, limit): Promise<ChannelRead> {
      const { data, error } = await client.rpc("latest_content_candidates", { p_channel: channel, p_limit: limit });
      if (error || !Array.isArray(data)) return { error: true }; // 메시지는 넘기지 않는다
      return { rows: data as unknown[] };
    },
  };
}

/** 예외를 던지지 않는다. 채널 상태로 빈 채널(ok 0)과 조회 실패(error)를 구분한다. */
export async function getLatestContent(now: Date = new Date()): Promise<LatestContentData> {
  try {
    const { posts, channels } = await loadLatestContent(deps(), now);
    return { posts, channels };
  } catch {
    return latestContentUnavailable("error");
  }
}
