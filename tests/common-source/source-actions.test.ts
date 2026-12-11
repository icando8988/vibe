/**
 * 공통 원문 관리자 서버 동작(source-actions.ts) 시험. Backend 서비스·getViewer·next 이동은 가짜.
 * 확인하는 것: 승인 관리자만 서비스를 부름, 실패는 같은 화면 주소의 오류 코드로, 사진 고르기 null과 [] 구분,
 * 확인이 필요한 갱신은 두 판 번호가 다 있을 때만 확인 칸, 다시 시도해도 되는 실패만 같은 요청 키를 돌려줌.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeCursor } from "@/components/common-source/source-picker";

vi.mock("server-only", () => ({}));
const m = vi.hoisted(() => ({
  viewer: {} as Record<string, unknown>,
  getSource: vi.fn(), createTargetFromSource: vi.fn(), createKitPost: vi.fn(), refreshTarget: vi.fn(), restoreTargetRevision: vi.fn(), captureKitPost: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("@/lib/auth/viewer", () => ({ getViewer: async () => m.viewer }));
vi.mock("@/server/publish-hub/service", () => ({
  getSource: m.getSource, createTargetFromSource: m.createTargetFromSource, createKitPost: m.createKitPost,
  refreshTarget: m.refreshTarget, restoreTargetRevision: m.restoreTargetRevision, captureKitPost: m.captureKitPost,
}));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error("REDIRECT"), { to }); },
  notFound: () => { throw new Error("NOT_FOUND"); },
}));

const ACTOR = "11111111-1111-4111-8111-111111111111";
const SRC = "22222222-2222-4222-8222-222222222222";
const TGT = "33333333-3333-4333-8333-333333333333";
const RK = "44444444-4444-4444-8444-444444444444";
const ADMIN = { kind: "member", approval: "approved", roles: ["admin"], userId: ACTOR };

const fd = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  return f;
};
/** 서버 동작을 불러 이동한 주소를 돌려준다(이동 없이 끝나면 실패). */
async function go(run: () => Promise<void>): Promise<string> {
  try {
    await run();
  } catch (e) {
    const to = (e as { to?: unknown }).to;
    if (typeof to === "string") return to;
    throw e;
  }
  throw new Error("이동 없이 끝남");
}
const actions = () => import("@/app/admin/publish/source-actions");
const q = (to: string) => Object.fromEntries(new URL(to, "https://x.test").searchParams);
const path = (to: string) => new URL(to, "https://x.test").pathname;
const fail = (code: string, extra: Record<string, unknown> = {}) => ({ ok: false, code, message: "m", ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  m.viewer = { ...ADMIN };
});

describe("sourcePickAction 원문 고르기", () => {
  it("승인 관리자가 아니면 서비스를 부르지 않고 ADMIN_ONLY", async () => {
    const { sourcePickAction } = await actions();
    for (const v of [{ kind: "guest" }, { ...ADMIN, approval: "pending" }, { ...ADMIN, roles: ["member"] }]) {
      m.viewer = v;
      const to = await go(() => sourcePickAction(fd({ channel: "tistory", source_id: SRC })));
      expect(q(to)).toMatchObject({ channel: "tistory", error: "ADMIN_ONLY" });
    }
    expect(m.getSource).not.toHaveBeenCalled();
    expect(m.createTargetFromSource).not.toHaveBeenCalled();
  });

  it("모르는 채널은 새 원문 쓰기로", async () => {
    const { sourcePickAction } = await actions();
    expect(await go(() => sourcePickAction(fd({ channel: "hub", start: "new" })))).toBe("/admin/publish/new");
  });

  it("새 원문: 키트 채널은 키트 새 글, 티스토리는 허브 새 원문", async () => {
    const { sourcePickAction } = await actions();
    expect(await go(() => sourcePickAction(fd({ channel: "threads", start: "new" })))).toBe("/admin/automation/threads/posts/new");
    expect(await go(() => sourcePickAction(fd({ channel: "naver_blog", start: "new" })))).toBe("/admin/automation/blog/write");
    // 티스토리·워드프레스: 채널을 단 새 원문 쓰기(저장 뒤 그 채널 초안 만들기 확인으로)
    expect(await go(() => sourcePickAction(fd({ channel: "tistory", start: "new" })))).toBe("/admin/publish/new?channel=tistory&start=new");
    expect(await go(() => sourcePickAction(fd({ channel: "wordpress", start: "new" })))).toBe("/admin/publish/new?channel=wordpress&start=new");
  });

  it("찾기·더 보기는 주소에 검색어와 커서만 싣는다", async () => {
    const { sourcePickAction } = await actions();
    expect(q(await go(() => sourcePickAction(fd({ channel: "instagram", q: " 부산 " }))))).toEqual({ channel: "instagram", q: "부산" });
    const cursor = encodeCursor({ updatedAt: "2026-12-10T01:00:00.000Z", id: SRC });
    expect(q(await go(() => sourcePickAction(fd({ channel: "instagram", q: "부산", cursor }))))).toEqual({ channel: "instagram", q: "부산", cursor });
  });

  it("망가진 원문 번호·커서는 INVALID_INPUT", async () => {
    const { sourcePickAction } = await actions();
    expect(q(await go(() => sourcePickAction(fd({ channel: "tistory", source_id: "x" }))))).toMatchObject({ error: "INVALID_INPUT" });
    expect(q(await go(() => sourcePickAction(fd({ channel: "tistory", cursor: "@@" }))))).toMatchObject({ error: "INVALID_INPUT" });
  });

  it("키트 채널에서 원문 사용 → 사진 고르기 단계(서비스 안 부름)", async () => {
    const { sourcePickAction } = await actions();
    const to = await go(() => sourcePickAction(fd({ channel: "naver_blog", source_id: SRC })));
    expect(q(to)).toEqual({ channel: "naver_blog", source: SRC });
    expect(m.getSource).not.toHaveBeenCalled();
  });

  it("티스토리에서 원문 사용 → 최신 판으로 허브 초안을 만들고 원문 화면으로", async () => {
    m.getSource.mockResolvedValue({ ok: true, data: { item: { archived: false }, content: { version: 7 }, versions: [] } });
    m.createTargetFromSource.mockResolvedValue({ ok: true, data: { target: { id: TGT } } });
    const { sourcePickAction } = await actions();
    const to = await go(() => sourcePickAction(fd({ channel: "tistory", source_id: SRC })));
    expect(to).toBe(`/admin/publish/${SRC}?notice=draft-made`);
    expect(m.getSource).toHaveBeenCalledWith({ actorId: ACTOR, itemId: SRC });
    expect(m.createTargetFromSource).toHaveBeenCalledWith({ actorId: ACTOR, itemId: SRC, sourceVersion: 7, platform: "tistory", preview: null });
    expect(m.revalidatePath).toHaveBeenCalledWith(`/admin/publish/${SRC}`);
  });

  it("보관 원문·판 번호 없음·조회 실패는 초안을 만들지 않는다", async () => {
    const { sourcePickAction } = await actions();
    m.getSource.mockResolvedValueOnce({ ok: true, data: { item: { archived: true }, content: { version: 2 }, versions: [] } });
    expect(q(await go(() => sourcePickAction(fd({ channel: "tistory", source_id: SRC }))))).toMatchObject({ error: "ARCHIVED" });
    m.getSource.mockResolvedValueOnce({ ok: true, data: { item: {}, content: {}, versions: [] } });
    expect(q(await go(() => sourcePickAction(fd({ channel: "tistory", source_id: SRC }))))).toMatchObject({ error: "UNKNOWN", raw: "FAILED" });
    m.getSource.mockResolvedValueOnce(fail("DENIED"));
    expect(q(await go(() => sourcePickAction(fd({ channel: "tistory", source_id: SRC }))))).toMatchObject({ error: "ADMIN_ONLY" });
    m.getSource.mockResolvedValueOnce(fail("NOT_CONFIGURED"));
    expect(q(await go(() => sourcePickAction(fd({ channel: "tistory", source_id: SRC }))))).toMatchObject({ error: "UNKNOWN", raw: "NOT_CONFIGURED" });
    expect(m.createTargetFromSource).not.toHaveBeenCalled();
  });

  it("초안 만들기 실패 코드는 그대로 보인다", async () => {
    m.getSource.mockResolvedValue({ ok: true, data: { item: {}, content: { version: 3 }, versions: [] } });
    m.createTargetFromSource.mockResolvedValue(fail("VERSION_CONFLICT"));
    const { sourcePickAction } = await actions();
    expect(q(await go(() => sourcePickAction(fd({ channel: "tistory", source_id: SRC }))))).toMatchObject({ channel: "tistory", error: "VERSION_CONFLICT" });
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it("초안 열기: 이 채널 키트 글이 있으면 키트 편집, 없으면 원문 화면", async () => {
    const { sourcePickAction } = await actions();
    expect(await go(() => sourcePickAction(fd({ channel: "threads", open_draft: SRC, [`kit_post_${SRC}`]: "kp_12" })))).toBe("/admin/automation/threads/posts/kp_12/edit");
    expect(await go(() => sourcePickAction(fd({ channel: "threads", open_draft: SRC, [`kit_post_${SRC}`]: "../x" })))).toBe(`/admin/publish/${SRC}`);
    expect(await go(() => sourcePickAction(fd({ channel: "tistory", open_draft: SRC, [`kit_post_${SRC}`]: "kp_12" })))).toBe(`/admin/publish/${SRC}`);
  });

  it("워드프레스 원문 선택은 사진 고르기로, 연결된 초안은 키트 편집으로 이동한다", async () => {
    const { sourcePickAction, createKitPostAction, captureKitAction } = await actions();
    const post = "77777777-7777-4777-8777-777777777777";
    const edit = `/admin/automation/wp/posts/${post}`;
    expect(await go(() => sourcePickAction(fd({ channel: "wordpress", source_id: SRC })))).toBe(`/admin/publish/new?channel=wordpress&source=${SRC}`);
    expect(await go(() => sourcePickAction(fd({ channel: "wordpress", open_draft: SRC, [`kit_post_${SRC}`]: post })))).toBe(edit);
    m.createKitPost.mockResolvedValue({ ok: true, data: { kitPostId: post } });
    expect(await go(() => createKitPostAction(fd({ channel: "wordpress", source_id: SRC, source_version: "2", request_key: RK, image_count: "0", image_choice_present: "1" })))).toBe(edit);
    expect(m.createKitPost).toHaveBeenCalledWith({ actorId: ACTOR, itemId: SRC, version: 2, channel: "wordpress", requestKey: RK, imageChoice: [] });
    m.captureKitPost.mockResolvedValue({ ok: true, data: { item: { id: SRC } } });
    expect(await go(() => captureKitAction(fd({ channel: "wordpress", kit_post_id: post, request_key: RK })))).toBe(edit);
    expect(m.captureKitPost).toHaveBeenCalledWith({ actorId: ACTOR, channel: "wordpress", kitPostId: post, requestKey: RK });
    expect(m.createTargetFromSource).not.toHaveBeenCalled();
  });
});

describe("createKitPostAction 원문 → 키트 글", () => {
  const base = { channel: "threads", source_id: SRC, source_version: "4", request_key: RK, image_count: "2" };

  it("양식이 틀리면 서비스를 부르지 않는다", async () => {
    const { createKitPostAction } = await actions();
    expect(q(await go(() => createKitPostAction(fd({ ...base, request_key: "x" }))))).toMatchObject({ channel: "threads", error: "INVALID_INPUT" });
    expect(await go(() => createKitPostAction(fd({ ...base, channel: "tistory" })))).toBe("/admin/publish/new");
    expect(q(await go(() => createKitPostAction(fd({ ...base, image_choice: "5" }))))).toMatchObject({ source: SRC, error: "INVALID_INPUT" });
    expect(m.createKitPost).not.toHaveBeenCalled();
  });

  it("관리자가 아니면 ADMIN_ONLY, 요청 키는 돌려주지 않는다", async () => {
    m.viewer = { kind: "guest" };
    const { createKitPostAction } = await actions();
    const r = q(await go(() => createKitPostAction(fd({ ...base, image_choice: "0" }))));
    expect(r).toMatchObject({ error: "ADMIN_ONLY" });
    expect(r.rk).toBeUndefined();
    expect(m.createKitPost).not.toHaveBeenCalled();
  });

  it("사진: 안 고름 null, 사진 없이 [], 고른 번호 [n]을 그대로 보낸다", async () => {
    m.createKitPost.mockResolvedValue({ ok: true, data: { kitPostId: "kp_1" } });
    const { createKitPostAction } = await actions();
    await go(() => createKitPostAction(fd(base)));
    await go(() => createKitPostAction(fd({ ...base, image_choice: "none" })));
    await go(() => createKitPostAction(fd({ ...base, image_choice: "1" })));
    expect(m.createKitPost.mock.calls.map((c) => c[0].imageChoice)).toEqual([null, [], [1]]);
    expect(m.createKitPost.mock.calls[0]?.[0]).toMatchObject({ actorId: ACTOR, itemId: SRC, version: 4, channel: "threads", requestKey: RK });
  });

  it("네이버는 표시가 있어야 고른 것으로, 번호는 오름차순", async () => {
    m.createKitPost.mockResolvedValue({ ok: true, data: { kitPostId: "kp_1" } });
    const { createKitPostAction } = await actions();
    const nb = { ...base, channel: "naver_blog", image_count: "5" };
    await go(() => createKitPostAction(fd(nb)));
    await go(() => createKitPostAction(fd({ ...nb, image_choice_present: "1" })));
    await go(() => createKitPostAction(fd({ ...nb, image_choice_present: "1", image_choice: ["3", "0"] })));
    expect(m.createKitPost.mock.calls.map((c) => c[0].imageChoice)).toEqual([null, [], [0, 3]]);
  });

  it("성공하면 키트 편집 화면, 글 번호가 이상하면 UNKNOWN", async () => {
    const { createKitPostAction } = await actions();
    m.createKitPost.mockResolvedValueOnce({ ok: true, data: { kitPostId: "kp_9" } });
    expect(await go(() => createKitPostAction(fd({ ...base, image_choice: "0" })))).toBe("/admin/automation/threads/posts/kp_9/edit");
    m.createKitPost.mockResolvedValueOnce({ ok: true, data: {} });
    expect(q(await go(() => createKitPostAction(fd({ ...base, image_choice: "0" }))))).toMatchObject({ error: "UNKNOWN", raw: "FAILED" });
  });

  it("다시 시도해도 되는 실패만 같은 요청 키를 돌려준다", async () => {
    const { createKitPostAction } = await actions();
    m.createKitPost.mockResolvedValueOnce(fail("IMAGE_IMPORT_FAILED"));
    expect(q(await go(() => createKitPostAction(fd({ ...base, image_choice: "0" }))))).toEqual({ channel: "threads", source: SRC, error: "IMAGE_IMPORT_FAILED", rk: RK });
    m.createKitPost.mockResolvedValueOnce(fail("IMAGE_CHOICE_REQUIRED"));
    const r = q(await go(() => createKitPostAction(fd(base))));
    expect(r).toMatchObject({ error: "IMAGE_CHOICE_REQUIRED" });
    expect(r.rk).toBeUndefined();
    m.createKitPost.mockResolvedValueOnce(fail("SOMETHING_NEW"));
    expect(q(await go(() => createKitPostAction(fd({ ...base, image_choice: "0" }))))).toMatchObject({ error: "UNKNOWN", raw: "SOMETHING_NEW" });
  });
});

describe("refreshTargetAction 최신 원문으로 갱신", () => {
  const base = { source_id: SRC, target_id: TGT, expected_target_version: "3", expected_source_version: "5" };

  it("두 판 번호가 없거나 틀리면 INVALID_INPUT", async () => {
    const { refreshTargetAction } = await actions();
    for (const bad of [{ expected_target_version: "" }, { expected_source_version: "0" }, { target_id: "x" }]) {
      const to = await go(() => refreshTargetAction(fd({ ...base, ...bad })));
      expect(path(to)).toBe(`/admin/publish/${SRC}`);
      expect(q(to)).toEqual({ cs_error: "INVALID_INPUT" });
    }
    expect(m.refreshTarget).not.toHaveBeenCalled();
  });

  it("관리자가 아니면 ADMIN_ONLY", async () => {
    m.viewer = { kind: "guest" };
    const { refreshTargetAction } = await actions();
    expect(q(await go(() => refreshTargetAction(fd(base))))).toEqual({ cs_error: "ADMIN_ONLY" });
    expect(m.refreshTarget).not.toHaveBeenCalled();
  });

  it("성공: 두 판 번호와 확인 값을 보내고 알림 줄로", async () => {
    m.refreshTarget.mockResolvedValue({ ok: true, data: { target: { version: 4, source_version: 5 } } });
    const { refreshTargetAction } = await actions();
    expect(await go(() => refreshTargetAction(fd(base)))).toBe(`/admin/publish/${SRC}?notice=draft-refreshed`);
    expect(m.refreshTarget).toHaveBeenCalledWith({ actorId: ACTOR, targetId: TGT, expectedTargetVersion: 3, expectedSourceVersion: 5, preview: null, overwriteConfirmed: false });
    await go(() => refreshTargetAction(fd({ ...base, overwrite_confirmed: "1" })));
    expect(m.refreshTarget.mock.calls[1]?.[0].overwriteConfirmed).toBe(true);
    expect(m.revalidatePath).toHaveBeenCalledWith(`/admin/publish/${SRC}`);
  });

  it("확인이 필요하면 바뀌는 칸과 두 판 번호를 주소로", async () => {
    m.refreshTarget.mockResolvedValue(fail("NEEDS_CONFIRM", { confirm: { changedKeys: ["title", "body_html"], targetVersion: 3, sourceVersion: 6 } }));
    const { refreshTargetAction } = await actions();
    expect(q(await go(() => refreshTargetAction(fd(base))))).toEqual({ cs_target: TGT, cs_confirm: "title,body_html", cs_tv: "3", cs_sv: "6" });
    expect(m.revalidatePath).not.toHaveBeenCalled();
  });

  it("확인 정보가 없으면 확인 칸을 열지 않고 오류", async () => {
    m.refreshTarget.mockResolvedValue(fail("NEEDS_CONFIRM"));
    const { refreshTargetAction } = await actions();
    expect(q(await go(() => refreshTargetAction(fd(base))))).toEqual({ cs_target: TGT, cs_error: "UNKNOWN", cs_raw: "NEEDS_CONFIRM" });
  });

  it("고정 오류 코드는 그대로", async () => {
    m.refreshTarget.mockResolvedValue(fail("TARGET_LOCKED"));
    const { refreshTargetAction } = await actions();
    expect(q(await go(() => refreshTargetAction(fd(base))))).toEqual({ cs_target: TGT, cs_error: "TARGET_LOCKED" });
  });

  it("원문 번호가 틀리면 발행 목록으로 돌아간다", async () => {
    const { refreshTargetAction } = await actions();
    expect(path(await go(() => refreshTargetAction(fd({ ...base, source_id: "../x" }))))).toBe("/admin/publish");
  });
});

describe("restoreRevisionAction 이전 초안으로 되돌리기", () => {
  const base = { source_id: SRC, target_id: TGT, revision: "2", expected_target_version: "5" };

  it("판 번호가 틀리면 INVALID_INPUT", async () => {
    const { restoreRevisionAction } = await actions();
    for (const bad of [{ revision: "0" }, { revision: "a" }, { expected_target_version: "" }, { target_id: "x" }]) {
      expect(q(await go(() => restoreRevisionAction(fd({ ...base, ...bad }))))).toEqual({ cs_error: "INVALID_INPUT" });
    }
    expect(m.restoreTargetRevision).not.toHaveBeenCalled();
  });

  it("성공하면 알림 줄, 실패는 초안 번호와 코드", async () => {
    const { restoreRevisionAction } = await actions();
    m.restoreTargetRevision.mockResolvedValueOnce({ ok: true, data: { target: {} } });
    expect(await go(() => restoreRevisionAction(fd(base)))).toBe(`/admin/publish/${SRC}?notice=draft-restored`);
    expect(m.restoreTargetRevision).toHaveBeenCalledWith({ actorId: ACTOR, targetId: TGT, revision: 2, expectedTargetVersion: 5 });
    m.restoreTargetRevision.mockResolvedValueOnce(fail("IMAGE_MISSING"));
    expect(q(await go(() => restoreRevisionAction(fd(base))))).toEqual({ cs_target: TGT, cs_error: "IMAGE_MISSING" });
    m.restoreTargetRevision.mockResolvedValueOnce(fail("FAILED"));
    expect(q(await go(() => restoreRevisionAction(fd(base))))).toEqual({ cs_target: TGT, cs_error: "UNKNOWN", cs_raw: "FAILED" });
  });

  it("관리자가 아니면 ADMIN_ONLY", async () => {
    m.viewer = { ...ADMIN, approval: "pending" };
    const { restoreRevisionAction } = await actions();
    expect(q(await go(() => restoreRevisionAction(fd(base))))).toEqual({ cs_error: "ADMIN_ONLY" });
    expect(m.restoreTargetRevision).not.toHaveBeenCalled();
  });
});

describe("상세 화면 연결 보정(12-11)", () => {
  it("[그대로 두기](intent=keep)는 서비스를 부르지 않고 원문 상세로만 돌아간다", async () => {
    const { refreshTargetAction } = await actions();
    const to = await go(() => refreshTargetAction(fd({ source_id: SRC, target_id: TGT, expected_target_version: "3", expected_source_version: "5", overwrite_confirmed: "1", intent: "keep" })));
    expect(to).toBe(`/admin/publish/${SRC}`);
    expect(m.refreshTarget).not.toHaveBeenCalled();
  });

  it("이전 초안 목록 단추 이름(restore_revision)의 판 번호로 되돌린다", async () => {
    const { restoreRevisionAction } = await actions();
    m.restoreTargetRevision.mockResolvedValue({ ok: true, data: {} });
    const to = await go(() => restoreRevisionAction(fd({ source_id: SRC, target_id: TGT, expected_target_version: "7", restore_revision: "2" })));
    expect(m.restoreTargetRevision).toHaveBeenCalledWith({ actorId: ACTOR, targetId: TGT, revision: 2, expectedTargetVersion: 7 });
    expect(to).toBe(`/admin/publish/${SRC}?notice=draft-restored`);
  });
});

describe("captureKitAction 키트 글 → 공통 원문", () => {
  const KIT = "abc_123";
  const EDIT = "/admin/automation/threads/posts/abc_123/edit";
  it("성공하면 서비스에 관리자·채널·키트 글·요청 키를 넘기고 같은 편집 화면으로", async () => {
    const { captureKitAction } = await actions();
    m.captureKitPost.mockResolvedValue({ ok: true, data: { item: { id: SRC }, replayed: false } });
    const to = await go(() => captureKitAction(fd({ channel: "threads", kit_post_id: KIT, request_key: RK })));
    expect(m.captureKitPost).toHaveBeenCalledWith({ actorId: ACTOR, channel: "threads", kitPostId: KIT, requestKey: RK });
    expect(to).toBe(EDIT);
    expect(m.revalidatePath).toHaveBeenCalledWith(EDIT);
  });
  it("관리자가 아니면 서비스를 부르지 않고 ADMIN_ONLY, 키 없음은 INVALID_INPUT", async () => {
    const { captureKitAction } = await actions();
    m.viewer = { kind: "member", approval: "approved", roles: [], userId: ACTOR };
    expect(q(await go(() => captureKitAction(fd({ channel: "naver_blog", kit_post_id: "42", request_key: RK }))))).toEqual({ ks_error: "ADMIN_ONLY" });
    m.viewer = { ...ADMIN };
    const to = await go(() => captureKitAction(fd({ channel: "instagram", kit_post_id: KIT, request_key: "x" })));
    expect(path(to)).toBe("/admin/automation/instagram/posts/abc_123/edit");
    expect(q(to)).toEqual({ ks_error: "INVALID_INPUT" });
    expect(m.captureKitPost).not.toHaveBeenCalled();
  });
  it("틀린 채널·글 번호는 원문 쓰기 화면으로", async () => {
    const { captureKitAction } = await actions();
    expect(await go(() => captureKitAction(fd({ channel: "wordpress", kit_post_id: KIT, request_key: RK })))).toBe("/admin/publish/new");
    expect(await go(() => captureKitAction(fd({ channel: "threads", kit_post_id: "../x", request_key: RK })))).toBe("/admin/publish/new");
  });
  it("다시 시도해도 되는 실패만 같은 요청 키, 모르는 코드는 ks_raw, 원문 번호가 이상하면 UNKNOWN", async () => {
    const { captureKitAction } = await actions();
    m.captureKitPost.mockResolvedValueOnce(fail("IMAGE_IMPORT_FAILED", { image_index: 2 }));
    const a = q(await go(() => captureKitAction(fd({ channel: "threads", kit_post_id: KIT, request_key: RK }))));
    expect(a.ks_error).toBe("IMAGE_IMPORT_FAILED");
    expect(a.ks_rk).toBe(RK);
    m.captureKitPost.mockResolvedValueOnce(fail("NEW_THING"));
    expect(q(await go(() => captureKitAction(fd({ channel: "threads", kit_post_id: KIT, request_key: RK }))))).toEqual({ ks_error: "UNKNOWN", ks_raw: "NEW_THING" });
    m.captureKitPost.mockResolvedValueOnce(fail("DENIED"));
    expect(q(await go(() => captureKitAction(fd({ channel: "threads", kit_post_id: KIT, request_key: RK }))))).toEqual({ ks_error: "ADMIN_ONLY" });
    m.captureKitPost.mockResolvedValueOnce({ ok: true, data: { item: { id: "nope" }, replayed: false } });
    expect(q(await go(() => captureKitAction(fd({ channel: "threads", kit_post_id: KIT, request_key: RK }))))).toEqual({ ks_error: "UNKNOWN", ks_raw: "FAILED" });
  });
});
