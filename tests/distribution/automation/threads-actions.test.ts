import { describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ collect: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (href: string) => { throw new Error("redirect:" + href); } }));
vi.mock("@/server/distribution/automation/threads/service", () => ({ collectTopics: m.collect }));
const { collectTopicsAction } = await import("@/app/admin/automation/threads/actions");

describe("글감 수집 서버 동작", () => {
  it("완료면 개수만, 그 밖에는 안내 코드만 주소에 싣는다(원천 주소 없음)", async () => {
    const f = new FormData();
    f.set("sourceUrl", "https://news.example.com/secret-path");
    m.collect.mockResolvedValueOnce({ notice: "collect_done", created: 2, duplicates: 1 });
    await expect(collectTopicsAction(f)).rejects.toThrow("redirect:/admin/automation/threads?notice=collect_done&count=2&dup=1");
    m.collect.mockResolvedValueOnce({ notice: "collect_blocked", created: 0, duplicates: 0 });
    await expect(collectTopicsAction(f)).rejects.toThrow(/^redirect:\/admin\/automation\/threads\?notice=collect_blocked$/);
    expect(m.collect).toHaveBeenCalledWith(f);
  });
});
