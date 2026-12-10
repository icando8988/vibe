/** 발행 허브 사진 올리기·미리보기(가짜 보관함, 바깥 요청 0). */
import { describe, expect, it, vi } from "vitest";
import { HUB_IMAGE_MAX_BYTES, isHubImagePath, prepareHubImageUpload, signHubImagePreviews, type ImageDeps } from "@/server/publish-hub/images";

const A = "00000000-0000-4000-8000-0000000000aa";
const ID = "0123456789abcdef0123456789abcdef";
const deps = (over: Partial<ImageDeps> = {}): ImageDeps => ({
  isAdmin: async (id) => id === A,
  signUpload: vi.fn(async (p: string) => `https://store.example.com/upload/${p}?token=x`),
  signRead: vi.fn(async (ps: string[]) => ps.map((p) => `https://store.example.com/read/${p}?t=1`)),
  newId: () => ID,
  ...over,
});

describe("사진 올리기 준비", () => {
  it("서버가 경로를 정하고(hub/32자.확장자) 서명 업로드 주소를 준다", async () => {
    const d = deps();
    expect(await prepareHubImageUpload(d, { actorId: A, contentType: "image/png", size: 1000 })).toEqual({ ok: true, data: { path: `hub/${ID}.png`, signedUrl: `https://store.example.com/upload/hub/${ID}.png?token=x` } });
    expect(isHubImagePath(`hub/${ID}.png`)).toBe(true);
  });
  it("형식·크기·관리자·보관함 없음", async () => {
    const d = deps();
    for (const [ct, size, code] of [["image/svg+xml", 10, "INVALID_INPUT"], ["text/html", 10, "INVALID_INPUT"], ["image/jpeg", 0, "INVALID_INPUT"], ["image/jpeg", 1.5, "INVALID_INPUT"], ["image/jpeg", HUB_IMAGE_MAX_BYTES + 1, "INVALID_INPUT"], ["toString", 10, "INVALID_INPUT"], ["__proto__", 10, "INVALID_INPUT"], ["constructor", 10, "INVALID_INPUT"], ["hasOwnProperty", 10, "INVALID_INPUT"]] as const) {
      expect(await prepareHubImageUpload(d, { actorId: A, contentType: ct, size }), ct).toMatchObject({ ok: false, code });
    }
    expect(await prepareHubImageUpload(d, { actorId: "00000000-0000-4000-8000-0000000000bb", contentType: "image/jpeg", size: 10 })).toMatchObject({ ok: false, code: "DENIED" });
    expect(d.signUpload).not.toHaveBeenCalled();
    expect(await prepareHubImageUpload(deps({ signUpload: async () => null }), { actorId: A, contentType: "image/jpeg", size: 10 })).toMatchObject({ ok: false, code: "NOT_CONFIGURED" });
    expect(await prepareHubImageUpload(deps({ newId: () => "../x" }), { actorId: A, contentType: "image/jpeg", size: 10 })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });
});

describe("미리보기 주소", () => {
  it("허브 경로만 서명하고 나머지는 null(순서 유지), 10장까지, 관리자만", async () => {
    const d = deps();
    const r = await signHubImagePreviews(d, { actorId: A, paths: [`hub/${ID}.jpg`, "../etc/passwd", `other/${ID}.jpg`, `hub/${ID}.gif`] });
    expect(r).toEqual({ ok: true, data: [`https://store.example.com/read/hub/${ID}.jpg?t=1`, null, null, `https://store.example.com/read/hub/${ID}.gif?t=1`] });
    expect(d.signRead).toHaveBeenCalledWith([`hub/${ID}.jpg`, `hub/${ID}.gif`], 600);
    expect(await signHubImagePreviews(d, { actorId: A, paths: Array(11).fill(`hub/${ID}.jpg`) })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await signHubImagePreviews(d, { actorId: "x", paths: [] })).toMatchObject({ ok: false, code: "DENIED" });
  });
});
