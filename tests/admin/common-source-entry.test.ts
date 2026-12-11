/**
 * 다섯 채널 입구 → 공통 원문 고르기 동선(Codex-master msg_cd1733b0d428, Codex-test msg_3066ffafddb0 보완).
 * - 입구 띠: 네 키트 틀(사이트 쪽)이 관리자에게만, 그 채널 입구와 새 글 화면 주소에서만 원문 고르기 링크를 보인다. 티스토리는 입구 화면 안.
 * - 티스토리·워드프레스 '새 원문': 채널을 단 새 원문 쓰기 → 저장하면 허용 목록 채널만 이어 받아 그 채널 초안 만들기 확인 → 단추로만 허브 초안.
 * 서비스·getViewer·next 이동은 가짜. 자동 발행 함수는 부르지 않는다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  viewer: {} as Record<string, unknown>,
  path: "/admin/automation/threads",
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fns: {} as Record<string, import("vitest").Mock<(...a: any[]) => any>>,
  revalidatePath: vi.fn(),
}));
const fn = (k: string) => (m.fns[k] ??= vi.fn());
vi.mock("@/lib/auth/viewer", () => ({ getViewer: async () => m.viewer }));
vi.mock("@/server/publish-hub/service", async () => {
  const tr = await vi.importActual<typeof import("@/server/publish-hub/transform")>("@/server/publish-hub/transform");
  const names = [
    "cancelTarget", "deleteWordpressPassword", "getItem", "markTistoryHandoffCopied", "queuePublish", "resolveTarget", "saveItem", "saveSettings", "saveTarget",
    "saveWordpressPassword", "setHubSwitch", "getSource", "listSources", "createTargetFromSource", "createKitPost", "captureKitPost", "refreshTarget", "restoreTargetRevision", "getKitLink",
  ];
  return { ...Object.fromEntries(names.map((n) => [n, (...a: unknown[]) => fn(n)(...a)])), suggestPreview: tr.buildPreview, overallStatus: tr.overallStatus, HUB_PLATFORMS: tr.HUB_PLATFORMS };
});
vi.mock("@/server/publish-hub/images-service", () => ({ prepareHubImageUpload: vi.fn(), signHubImagePreviews: vi.fn(), setHubImageCleanupMode: vi.fn() }));
vi.mock("@/server/publish-hub/worker-service", () => ({ lookupWordpressTarget: vi.fn(), testWordpressConnection: vi.fn() }));
vi.mock("@/server/distribution/runtime-controls-view", () => ({ readLiveControls: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error("REDIRECT"), { to }); },
  notFound: () => { throw new Error("NOT_FOUND"); },
  usePathname: () => m.path,
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));

const ACTOR = "11111111-1111-4111-8111-111111111111";
const SRC = "22222222-2222-4222-8222-222222222222";
const ADMIN = { kind: "member", approval: "approved", roles: ["admin"], userId: ACTOR };
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.append(k, v);
  return f;
};
async function go(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (e) {
    const to = (e as { to?: unknown }).to;
    if (typeof to === "string") return to;
    throw e;
  }
  throw new Error("이동 없이 끝남");
}
const S0 = { tone: null, message: null } as never;
const html = (n: ReactNode) => renderToStaticMarkup(n as never);

beforeEach(() => {
  for (const f of Object.values(m.fns)) f.mockReset();
  m.revalidatePath.mockReset();
  m.viewer = { ...ADMIN };
});

describe("주소 함수와 허용 목록", async () => {
  const F = await import("@/app/admin/publish/_source/form");
  it("start=new는 주소 앞쪽에 고정, 허브 채널 허용 목록은 티스토리·워드프레스만", () => {
    expect(F.pickerHref("tistory", { start: "new" })).toBe("/admin/publish/new?channel=tistory&start=new");
    expect(F.pickerHref("wordpress", { source: SRC, error: "X" })).toBe(`/admin/publish/new?channel=wordpress&source=${SRC}&error=X`);
    for (const ok of ["tistory", "wordpress"]) expect(F.isHubPickChannel(ok)).toBe(true);
    for (const no of ["threads", "instagram", "naver_blog", "Tistory", "tistory ", "", null, ["tistory"], "javascript:alert(1)"]) expect(F.isHubPickChannel(no)).toBe(false);
    expect(F.parsePickQuery({ channel: "tistory", start: "new" })).toMatchObject({ channel: "tistory", start: true });
    expect(F.parsePickQuery({ channel: "tistory", start: "old" })).toMatchObject({ start: false });
    expect(F.parsePickQuery({ channel: "tistory", start: ["new", "new"] })).toMatchObject({ start: false });
  });
});

describe("고르기 단추와 저장 동작", async () => {
  const SA = await import("@/app/admin/publish/source-actions");
  const A = await import("@/app/admin/publish/actions");
  it("새 원문: 티스토리·워드프레스는 채널을 단 새 원문 쓰기, 키트 채널은 키트 새 글(그대로)", async () => {
    expect(await go(() => SA.sourcePickAction(fd({ channel: "tistory", start: "new" })))).toBe("/admin/publish/new?channel=tistory&start=new");
    expect(await go(() => SA.sourcePickAction(fd({ channel: "wordpress", start: "new" })))).toBe("/admin/publish/new?channel=wordpress&start=new");
    expect(await go(() => SA.sourcePickAction(fd({ channel: "instagram", start: "new" })))).toBe("/admin/automation/instagram/posts/new");
  });
  it("새 원문 저장: 허용 목록 채널이면 그 채널 초안 만들기 확인으로, 초안·발행 함수는 부르지 않는다", async () => {
    fn("saveItem").mockResolvedValue({ ok: true, data: { id: SRC } });
    for (const ch of ["tistory", "wordpress"]) {
      const to = await go(() => A.saveItemAction(S0, fd({ channel: ch, title: "제목", bodyHtml: "<p>본문</p>", images: "[]" })));
      expect(to).toBe(`/admin/publish/new?channel=${ch}&source=${SRC}`);
    }
    expect(fn("saveItem")).toHaveBeenCalledTimes(2);
    expect(fn("saveItem").mock.calls[0]?.[0]).not.toHaveProperty("channel");
    for (const k of ["createTargetFromSource", "queuePublish", "saveTarget"]) expect(fn(k)).not.toHaveBeenCalled();
  });
  it("새 원문 저장: 목록 밖 채널·고치기 저장은 원래대로 원문 화면", async () => {
    fn("saveItem").mockResolvedValue({ ok: true, data: { id: SRC } });
    for (const ch of ["threads", "naver_blog", "evil", "https://x.test", "", "tistory/../x"]) {
      expect(await go(() => A.saveItemAction(S0, fd({ channel: ch, title: "제목", bodyHtml: "<p>본문</p>", images: "[]" })))).toBe(`/admin/publish/${SRC}?notice=created`);
    }
    expect(await go(() => A.saveItemAction(S0, fd({ channel: "tistory", itemId: SRC, expectedVersion: "2", title: "제목", bodyHtml: "<p>본문</p>", images: "[]" })))).toBe(`/admin/publish/${SRC}?notice=saved`);
  });
  it("관리자 아니면 저장도 이동도 없음", async () => {
    m.viewer = { kind: "anonymous", reason: "not_signed_in" };
    const out = await A.saveItemAction(S0, fd({ channel: "tistory", title: "제목", bodyHtml: "<p>본문</p>", images: "[]" }));
    expect(out).toMatchObject({ tone: "error" });
    expect(fn("saveItem")).not.toHaveBeenCalled();
  });
  it("확인 화면 단추(source_id)는 기존 '이 원문으로 초안 만들기'와 같은 길: 최신 판으로 허브 초안 하나, 원문 화면으로", async () => {
    fn("getSource").mockResolvedValue({ ok: true, data: { item: { archived: false }, content: { version: 3 } } });
    fn("createTargetFromSource").mockResolvedValue({ ok: true, data: {} });
    expect(await go(() => SA.sourcePickAction(fd({ channel: "tistory", source_id: SRC })))).toBe(`/admin/publish/${SRC}?notice=draft-made`);
    expect(fn("createTargetFromSource")).toHaveBeenCalledWith({ actorId: ACTOR, itemId: SRC, sourceVersion: 3, platform: "tistory", preview: null });
    expect(fn("queuePublish")).not.toHaveBeenCalled();
  });
});

describe("새 원문 화면(/admin/publish/new)", async () => {
  const { default: NewPage } = await import("@/app/admin/publish/new/page");
  const page = async (sp: Record<string, string>) => html(await NewPage({ searchParams: Promise.resolve(sp) }));
  it("티스토리·워드프레스 start=new: 채널 숨은 칸 달린 원문 쓰기와 안내, 원문 목록은 읽지 않음", async () => {
    for (const ch of ["tistory", "wordpress"]) {
      const h = await page({ channel: ch, start: "new" });
      expect(h).toContain(`<input type="hidden" name="channel" value="${ch}"/>`);
      expect(h).toContain("초안을 만들지 확인하는 화면으로 이어집니다. 자동으로 올리지 않습니다.");
    }
    expect(fn("listSources")).not.toHaveBeenCalled();
  });
  it("키트 채널 start=new는 무시하고 원문 고르기(키트 새 글은 고르기 단추에서)", async () => {
    fn("listSources").mockResolvedValue({ ok: true, data: { sources: [], next_cursor: null } });
    const h = await page({ channel: "threads", start: "new" });
    expect(h).toContain("어떤 원문으로 시작할까요?");
    expect(h).not.toContain('name="channel" value="threads"/><input');
  });
  it("source=: 초안 만들기 확인(단추로만 만듦), 보관 원문은 단추 없음, 조회 실패는 오류와 다른 원문 고르기", async () => {
    fn("getSource").mockResolvedValue({ ok: true, data: { item: { archived: false }, content: { version: 2, title: "제주 한 바퀴" } } });
    const h = await page({ channel: "tistory", source: SRC });
    expect(h).toContain("티스토리 초안 만들기");
    expect(h).toContain(`value="${SRC}" name="source_id"`);
    expect(h).toContain("원문 v2");
    expect(h).toContain(`href="/admin/publish/${SRC}"`);
    expect(fn("createTargetFromSource")).not.toHaveBeenCalled();
    fn("getSource").mockResolvedValue({ ok: true, data: { item: { archived: true }, content: { version: 2, title: "보관" } } });
    const arch = await page({ channel: "tistory", source: SRC });
    expect(arch).toContain("보관된 원문입니다");
    expect(arch).not.toContain('name="source_id"');
    fn("getSource").mockResolvedValue({ ok: false, code: "NOT_FOUND", message: "m" });
    const nf = await page({ channel: "tistory", source: SRC });
    expect(nf).not.toContain('name="source_id"');
    expect(nf).toContain('href="/admin/publish/new?channel=tistory">다른 원문 고르기');
  });
});

describe("채널 입구 띠", async () => {
  const { KitStartSlot, KIT_START_PATHS } = await import("@/app/admin/publish/_source/kit-start-slot");
  const slot = async (channel: keyof typeof KIT_START_PATHS, path: string) => {
    m.path = path;
    return html(await KitStartSlot({ channel }));
  };
  it("관리자에게, 그 채널 입구와 새 글 주소에서만 원문 고르기 링크", async () => {
    const want: Record<string, [string, string]> = {
      threads: ["/admin/publish/new?channel=threads", "쓰레드"], instagram: ["/admin/publish/new?channel=instagram", "인스타그램"],
      naver_blog: ["/admin/publish/new?channel=naver_blog", "네이버 블로그"], wordpress: ["/admin/publish/new?channel=wordpress", "워드프레스"],
    };
    for (const [ch, paths] of Object.entries(KIT_START_PATHS) as [keyof typeof KIT_START_PATHS, readonly string[]][]) {
      for (const p of [...paths, `${paths[0]}/`]) {
        const h = await slot(ch, p);
        expect(h, `${ch} ${p}`).toContain(`href="${want[ch]![0]}"`);
        expect(h).toContain('aria-label="공통 원문에서 시작"');
      }
      for (const p of ["/admin/automation/threads/posts", "/admin/automation/blog/posts/abc/edit", "/admin/automation/wp/write", "/admin/automation/instagram/posts/x/edit", "/admin/publish"]) {
        if (paths.includes(p)) continue;
        expect(await slot(ch, p), `${ch} ${p}`).toBe("");
      }
    }
  });
  it("입구·새 글 주소는 넘김(redirect)을 따라간 실제 도착 화면이 띠 주소 목록에 있다(네이버 새 글 = write/ai-form, Codex-test msg_bbfbb972e9c1)", () => {
    const entries: [keyof typeof KIT_START_PATHS, string][] = [
      ["threads", "/admin/automation/threads"], ["threads", "/admin/automation/threads/posts/new"],
      ["instagram", "/admin/automation/instagram"], ["instagram", "/admin/automation/instagram/posts/new"],
      ["naver_blog", "/admin/automation/blog"], ["naver_blog", "/admin/automation/blog/write"],
      ["wordpress", "/admin/automation/wp"],
    ];
    const pageOf = (p: string) => readFileSync(join(process.cwd(), "src/app", p, "page.tsx"), "utf8");
    for (const [ch, start] of entries) {
      let p = start;
      for (let hop = 0; hop < 3; hop++) {
        const to = /\bredirect\(\s*["'`]([^"'`]+)["'`]\s*\)/.exec(pageOf(p))?.[1];
        if (!to) break;
        p = to;
      }
      expect(KIT_START_PATHS[ch], `${start} → ${p}`).toContain(p);
    }
    // 띠 주소는 모두 넘기지 않고 그려지는 화면이다
    for (const paths of Object.values(KIT_START_PATHS)) for (const p of paths) expect(pageOf(p), p).not.toMatch(/\bredirect\(/);
  });
  it("관리자가 아니면 아무것도 그리지 않는다", async () => {
    for (const v of [{ kind: "anonymous", reason: "not_signed_in" }, { ...ADMIN, roles: [] }, { ...ADMIN, approval: "pending" }]) {
      m.viewer = v;
      expect(await slot("threads", "/admin/automation/threads")).toBe("");
    }
  });
  it("네 키트 틀이 자기 채널 자리를 children 앞에 둔다, 티스토리 입구는 화면 안 링크", async () => {
    const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
    for (const [file, ch] of [["threads/layout.tsx", "threads"], ["instagram/layout.tsx", "instagram"], ["blog/layout.tsx", "naver_blog"], ["wp/layout.tsx", "wordpress"]] as const) {
      const s = src(`src/app/admin/automation/${file}`);
      expect(s.split("<KitStartSlot ").length, file).toBe(2);
      expect(s, file).toContain(`<KitStartSlot channel="${ch}" />`);
      expect(s.indexOf("<KitStartSlot ")).toBeLessThan(s.indexOf("{children}"));
    }
    const { TistoryQueue, TISTORY_PICK_HREF } = await import("@/app/admin/automation/tistory/_view/tistory-queue");
    const { pickerHref } = await import("@/app/admin/publish/_source/form");
    expect(TISTORY_PICK_HREF).toBe(pickerHref("tistory"));
    for (const result of [{ ok: true as const, rows: [], total: 0, next: null, paged: false }, { ok: false as const, message: "실패" }]) {
      expect(html(createElement(TistoryQueue, { result }))).toContain(`href="${TISTORY_PICK_HREF}">원문 골라 티스토리 글 시작`);
    }
  });
});
