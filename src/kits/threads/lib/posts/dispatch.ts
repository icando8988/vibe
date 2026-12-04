import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dispatchKitScheduledPosts, type KitDispatchResult } from "./kit-dispatch";

export type DispatchResult = KitDispatchResult;
export async function dispatchAllScheduledPosts(_options: { excludeUserIds?: string[]; failWithMessage?: string } = {}): Promise<DispatchResult[]> {
  return dispatchKitScheduledPosts(null, 10);
}
export async function dispatchMemberScheduledPosts(userId: string): Promise<DispatchResult[]> {
  return dispatchKitScheduledPosts(userId, 10);
}
export async function dispatchScheduledPostsForUser(_client: SupabaseClient, userId: string): Promise<DispatchResult[]> {
  return dispatchKitScheduledPosts(userId, 10);
}
