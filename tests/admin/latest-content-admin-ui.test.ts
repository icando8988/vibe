/**
 * LATEST-CONTENT R4 관리자 '최신콘텐츠 노출 관리' 화면 시험(합성 자료는 이 시험 안에서만).
 * 근거: Codex-master msg_d05a703826d3·msg_b08571410e17, Claude-back 계약 BE-LATEST-CONTENT-R4-CONTRACT r4, AGY 시안 DESIGN-ADMIN-LATEST-CONTENT-20261211 R2.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { LatestContentChannel } from "@/lib/content/latest-content";
import { LATEST_CONTENT_CHANNELS } from "@/lib/content/latest-content";
import type { LatestContentAdminData, LatestContentAdminItem, LatestContentAdminResult } from "@/server/latest-content/admin-core";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/latest-content", redirect: () => { throw new Error("redirect"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const admin = vi.hoisted(() => ({ result: { status: "not_ready" } as unknown, opts: [] as unknown[] }));
vi.mock("@/server/latest-content/admin", () => ({ getLatestContentAdmin: async (o?: unknown) => { admin.opts.push(o); return admin.result; } }));

import { LatestContentAdminList } from "@/app/admin/latest-content/_view/latest-content-admin-list";
import { adminFilterHref, adminHiddenPageHref, parseHiddenPage } from "@/app/admin/latest-content/_view/latest-content-admin-params";
import AdminLatestContentPage from "@/app/admin/latest-content/page";
import { ADMIN_MENU } from "@/components/admin/admin-menu-links";

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
let n = 0;
const item = (channel: LatestContentChannel, day: number, hidden = false, extra: Partial<LatestContentAdminItem> = {}): LatestContentAdminItem => {
  n += 1;
  return { key: `k${n}`, channel, title: `제목 ${n}`, summary: `요약 ${n}`, url: `https://example.com/${channel}/${n}`, publishedAt: `2026-12-${String(day).padStart(2, "0")}T01:00:00Z`, hidden, ...extra };
};
const data = (items: LatestContentAdminItem[], over: Partial<LatestContentAdminData> = {}): LatestContentAdminData => {
  const channels = Object.fromEntries(LATEST_CONTENT_CHANNELS.map((c) => [c, { state: "ok", shown: items.filter((i) => i.channel === c && !i.hidden).length, hidden: items.filter((i) => i.channel === c && i.hidden).length, hiddenMore: false }])) as LatestContentAdminData["channels"];
  return { items, channels, hiddenPage: null, ...over };
};
const act = async (p: { notice: null; key: null; seq: number }) => p;
const render = (d: LatestContentAdminData, channel: LatestContentChannel | null = null, hiddenOnly = false) =>
  renderToStaticMarkup(createElement(LatestContentAdminList, { data: d, channel, hiddenOnly, action: act as never })).replace(/<!-- -->/g, "");
const rows = (h: string) => (h.match(/<li class="ds-alc-item"/g) ?? []).length;
const chip = (h: string, label: string) => h.match(new RegExp(`<a class="ds-lc-chip"[^>]*>${label}(?: (\\d+))?</a>`))?.[1];

const sample = () => [item("threads", 11), item("naver_blog", 10, true), item("instagram", 9, false, { title: null, summary: null }), item("tistory", 8, true), item("wordpress", 7)];

describe("목록 행", () => {
  it("노출 중 → 위험 단추 '노출 중지'(hidden=1), 중지됨 → 주 단추 '다시 노출'(hidden=0), key 그대로, 원문 새 창", () => {
    const d = data(sample());
    const h = render(d);
    expect(rows(h)).toBe(5);
    const [on, off] = d.items as [LatestContentAdminItem, LatestContentAdminItem];
    expect(h).toContain(`<input type="hidden" name="key" value="${on.key}"/><input type="hidden" name="hidden" value="1"/><button type="submit" class="ds-button ds-button--danger" aria-label="노출 중지: ${on.title}">노출 중지</button>`);
    expect(h).toContain(`<input type="hidden" name="key" value="${off.key}"/><input type="hidden" name="hidden" value="0"/><button type="submit" class="ds-button ds-button--primary" aria-label="다시 노출: ${off.title}">다시 노출</button>`);
    expect(h).toContain('<span class="ds-alc-state ds-alc-state--on">노출 중</span>');
    expect(h).toContain('<span class="ds-alc-state ds-alc-state--off">노출 중지됨</span>');
    expect(h).toContain(`href="${on.url}" target="_blank" rel="noopener noreferrer">원문 확인 <span aria-hidden="true">↗</span><span class="ds-visually-hidden">(새 창)</span></a>`);
    expect(h).toContain('<h3 class="ds-lc-title">인스타 공개 글</h3>');
    expect(h).toContain("노출 중 3건 · 중지 2건");
    expect(h).not.toMatch(/role="(status|alert)"/); // 처음 그릴 때는 알림 없음
  });

  it("칩 개수 = 그 조건의 행 수, 중지됨만 거르기, 채널 거르기", () => {
    const d = data([...sample(), item("threads", 6, true)]);
    const all = render(d);
    expect(Number(chip(all, "전체"))).toBe(rows(all));
    const off = render(d, null, true);
    expect(rows(off)).toBe(3);
    expect(chip(off, "전체")).toBe("3");
    expect(chip(off, "쓰레드")).toBe("1");
    expect(off).toContain('aria-current="true" href="/admin/latest-content?hidden=1">중지됨만</a>');
    const th = render(d, "threads");
    expect(rows(th)).toBe(2);
    expect(th).toContain("노출 중 1건 · 중지 1건");
    expect(th).toContain('aria-current="true" href="/admin/latest-content?channel=threads">쓰레드 2</a>');
  });

  it("빈 목록·조건 0건·일부 채널 실패·전체 실패", () => {
    expect(render(data([]))).toContain("발행이 확인된 채널 글이 아직 없습니다");
    expect(render(data([item("threads", 3)]), null, true)).toContain("노출을 중지한 글이 없습니다");
    const part = data([item("threads", 3)]);
    part.channels.tistory = { state: "error" };
    const ph = render(part);
    expect(ph).toContain("일부 채널(티스토리)을 불러오지 못해");
    expect(ph).toMatch(/<a class="ds-lc-chip"[^>]*>티스토리<\/a>/);
    const allErr = data([]);
    for (const c of LATEST_CONTENT_CHANNELS) allErr.channels[c] = { state: "error" };
    expect(render(allErr)).toContain('role="alert"><strong class="ds-notice-title">발행 확인 글 목록을 불러오지 못했습니다');
  });
});

describe("오래된 중지 글 쪽 넘김(계약 r4)", () => {
  it("첫 응답에서 그 채널 hiddenMore면 '더 오래된 노출 중지 글 보기' → hiddenPage=2", () => {
    const d = data([item("tistory", 5, true)]);
    (d.channels.tistory as { hiddenMore: boolean }).hiddenMore = true;
    expect(render(d, "tistory", true)).toContain('href="/admin/latest-content?channel=tistory&amp;hidden=1&amp;hiddenPage=2">더 오래된 노출 중지 글 보기');
    expect(render(d, null, true)).toContain("채널을 고르면 더 오래된 글을 볼 수 있습니다");
  });

  it("쪽 화면: 그 채널 중지 글만, 이전·다음·처음 목록, 칩 없음", () => {
    const d = data([item("tistory", 4, true), item("tistory", 3, true)], { hiddenPage: { channel: "tistory", page: 2, hasMore: true } });
    const h = render(d);
    expect(rows(h)).toBe(2);
    expect(h).toContain("티스토리 노출 중지 글 2쪽");
    expect(h).toContain('href="/admin/latest-content?channel=tistory&amp;hidden=1&amp;hiddenPage=1">← 1쪽</a>');
    expect(h).toContain('href="/admin/latest-content?channel=tistory&amp;hidden=1&amp;hiddenPage=3">3쪽 →</a>');
    expect(h).toContain('href="/admin/latest-content?channel=tistory&amp;hidden=1">처음 목록으로</a>');
    expect(h).not.toContain('aria-label="채널 고르기"');
    const last = render(data([item("tistory", 2, true)], { hiddenPage: { channel: "tistory", page: 1, hasMore: false } }));
    expect(last).not.toContain("← ");
    expect(last).not.toContain("쪽 →");
  });

  it("주소 해석: 쪽 번호 1~1000 정수 글자만", () => {
    expect(parseHiddenPage("2")).toBe(2);
    expect(parseHiddenPage(["1000", "3"])).toBe(1000);
    for (const v of [undefined, "", "0", "-1", "1.5", "1001", "01", "2a", " 2"]) expect(parseHiddenPage(v)).toBeNull();
    expect(adminFilterHref(null, false)).toBe("/admin/latest-content");
    expect(adminFilterHref("wordpress", true)).toBe("/admin/latest-content?channel=wordpress&hidden=1");
    expect(adminHiddenPageHref("tistory", 3)).toBe("/admin/latest-content?channel=tistory&hidden=1&hiddenPage=3");
  });
});

describe("화면(page)·메뉴·소스", () => {
  const page = async (sp: Record<string, string>) => renderToStaticMarkup(await AdminLatestContentPage({ searchParams: Promise.resolve(sp) }));

  it("denied·not_ready·error 안내", async () => {
    admin.result = { status: "denied" } satisfies LatestContentAdminResult;
    expect(await page({})).toContain("승인된 관리자만 이용할 수 있습니다");
    admin.result = { status: "not_ready" };
    expect(await page({})).toContain("저장소 연결이 아직 준비되지 않았습니다");
    admin.result = { status: "error" };
    expect(await page({})).toContain("발행 확인 글 목록을 불러오지 못했습니다");
  });

  it("쪽 넘김 요청은 채널과 쪽 번호가 둘 다 맞을 때만 보낸다", async () => {
    admin.result = { status: "ok", data: data([]) } satisfies LatestContentAdminResult;
    admin.opts = [];
    await page({ channel: "tistory", hiddenPage: "2" });
    await page({ hiddenPage: "2" });
    await page({ channel: "tistory", hiddenPage: "0" });
    await page({ channel: "x", hiddenPage: "2" });
    expect(admin.opts).toEqual([{ channel: "tistory", hiddenPage: 2 }, undefined, undefined, undefined]);
    const h = await page({});
    expect(h).toContain("<h1>최신콘텐츠 노출 관리</h1>");
    expect(h).toContain('href="/latest-content" target="_blank" rel="noopener noreferrer">최신콘텐츠 보기');
  });

  it("메뉴: 12-12 주인님 지시로 '최신콘텐츠' 칸 없음(화면은 주소로 남음), 홈화면관리 다음은 훈련 기록", () => {
    const labels = ADMIN_MENU.map((m) => m.label as string);
    expect(labels).not.toContain("최신콘텐츠");
    expect(ADMIN_MENU.some((m) => (m.href as string) === "/admin/latest-content")).toBe(false);
    const i = labels.indexOf("홈화면관리");
    expect(labels[i - 1]).toBe("워드프레스");
    expect(labels[i + 1]).toBe("훈련 기록");
  });

  it("CSS: 상태 칩·쪽 넘김 칩은 내용 폭 칸 안이라 여백을 %가 아닌 화면 폭 기준으로(1440에서 두 칩 세로 쌓임 막기, 12-12 실측)", () => {
    const css = read("src/styles/design.css");
    expect(css).toContain(":is(.ds-alc-scope, .ds-alc-pager) .ds-lc-chip { padding-inline: min(.95rem, 4vw); }");
    expect(css).toContain(".ds-alc-scope { flex-shrink: 0; }");
  });
  it("소스: 화면은 서버 키·DB를 직접 쓰지 않고, 목록은 'use client'에서 서버 전용 모듈을 형식으로만 가져온다", () => {
    const pageSrc = read("src/app/admin/latest-content/page.tsx");
    expect(pageSrc).toContain('export const dynamic = "force-dynamic";');
    expect(pageSrc).not.toMatch(/service_role|createClient|@supabase|process\.env/);
    const list = read("src/app/admin/latest-content/_view/latest-content-admin-list.tsx");
    expect(list.startsWith('"use client";')).toBe(true);
    expect(list).not.toMatch(/from "@\/server\/latest-content\/admin"/);
    expect(list).not.toMatch(/process\.env|@supabase/);
  });
});
