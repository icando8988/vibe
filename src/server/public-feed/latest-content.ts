import "server-only";
import { getPublicChannelFeeds } from "./index";
import { latestContentUnavailable, type LatestContentData, type LatestContentPost } from "@/lib/content/latest-content";

/** 다섯 채널의 발행 조회가 연결될 때까지 홈에서 공개하던 네이버 글을 읽는다. */
export async function getLatestContent(): Promise<LatestContentData> {
  const data = latestContentUnavailable("not_configured");
  const result = await getPublicChannelFeeds();
  if (result.status !== "ok") {
    if (result.status !== "not_configured") data.channels.naver_blog = { state: "error" };
    return data;
  }

  const blog = result.data.feeds.find((feed) => feed.channel === "blog");
  if (!blog || result.data.availability.blog !== "supported") return data;

  const posts = blog.posts.map((post): LatestContentPost => ({
    id: post.id,
    channel: "naver_blog",
    title: post.title ?? null,
    summary: post.summary ?? null,
    url: post.url,
    publishedAt: post.publishedAt,
  }));
  data.channels.naver_blog = { state: "ok", count: posts.length };
  return { posts, channels: data.channels };
}
