// 분야 버튼(구글 뉴스 공식 분야 피드)·국내(hl=ko)/해외(hl=en) 선택·최대 5건만 더했다. 외부 요청은 하지 않는다(호출하는 쪽이 fetchPublicHtml로 읽음).
import * as cheerio from "cheerio";

export const NEWS_WINDOW_HOURS = 72;
export const MAX_NEWS_ITEMS = 5;
export type NewsRegion = "ko" | "en";
export interface TopicNewsItem { title: string; url: string; source: string; publishedAt: string; summary: string }

/** 구글 뉴스 공식 분야(섹션) 피드 — 버튼 표시 순서 */
export const NEWS_TOPICS = [
  { id: "TECHNOLOGY", label: "IT·과학기술", icon: "💻" },
  { id: "BUSINESS", label: "경제·비즈니스", icon: "📈" },
  { id: "HEALTH", label: "건강", icon: "🩺" },
  { id: "ENTERTAINMENT", label: "연예·문화", icon: "🎬" },
  { id: "SPORTS", label: "스포츠", icon: "⚽" },
  { id: "SCIENCE", label: "과학", icon: "🔬" },
] as const;
export type NewsTopicId = (typeof NEWS_TOPICS)[number]["id"];

export const isNewsTopic = (v: unknown): v is NewsTopicId => NEWS_TOPICS.some((t) => t.id === v);
export const newsRegion = (v: unknown): NewsRegion => (v === "en" ? "en" : "ko");

function localeQuery(region: NewsRegion): string {
  return region === "en" ? "hl=en-US&gl=US&ceid=US:en" : "hl=ko&gl=KR&ceid=KR:ko";
}

/** 분야 피드 주소(키워드가 있으면 검색 피드) */
export function newsFeedUrl(input: { topic?: NewsTopicId; query?: string; region: NewsRegion }): string {
  const q = String(input.query ?? "").trim().slice(0, 100);
  if (q) return `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&${localeQuery(input.region)}`;
  return `https://news.google.com/rss/headlines/section/topic/${input.topic ?? "TECHNOLOGY"}?${localeQuery(input.region)}`;
}

const strip = (html: string) => cheerio.load(`<div>${html}</div>`)("div").text().replace(/\s+/g, " ").trim();

/** 구글 뉴스 RSS XML에서 최근 72시간 기사만 최신순 최대 5건 고른다. 외부 요청은 하지 않는다. */
export function parseTopicNews(xml: string, now = Date.now(), max = MAX_NEWS_ITEMS): TopicNewsItem[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  if (!$("rss, feed").length) throw new Error("구글 뉴스 피드를 읽지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
  const items: TopicNewsItem[] = [];
  $("item").each((_, element) => {
    const item = $(element);
    const source = item.find("source").first().text().replace(/\s+/g, " ").trim().slice(0, 60);
    let title = item.find("title").first().text().replace(/\s+/g, " ").trim();
    while (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3)).trim();
    const url = item.find("link").first().text().trim();
    const at = Date.parse(item.find("pubDate").first().text().trim());
    if (!title || !/^https:\/\//.test(url) || !Number.isFinite(at)) return;
    if (at > now + 3600_000 || now - at > NEWS_WINDOW_HOURS * 3600_000) return;
    if (items.some((entry) => entry.title === title)) return;
    let summary = strip(item.find("description").first().text());
    if (summary.startsWith(title)) summary = summary.slice(title.length).trim();
    items.push({ title: title.slice(0, 200), url, source, publishedAt: new Date(at).toISOString(), summary: summary.slice(0, 400) });
  });
  return items.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, max);
}

/** AI 정리용 원문 묶음 */
export function newsRawText(items: TopicNewsItem[], region: NewsRegion): string {
  const day = (iso: string) => new Date(iso).toLocaleDateString(region === "en" ? "en-US" : "ko-KR", { timeZone: region === "en" ? "UTC" : "Asia/Seoul" });
  return items.map((item, i) => `[뉴스 ${i + 1}] ${item.title}\n언론사: ${item.source || "미상"} · ${day(item.publishedAt)}${item.summary ? `\n요약: ${item.summary}` : ""}\n출처: ${item.url}`).join("\n\n");
}
