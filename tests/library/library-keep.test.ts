/**
 * 묶음 D: 키트 그림 → 「📚 자료실에 보관」(주인님 결정 2026-12-07, 키트 → 자료실 비공개 복사, 900MiB 안).
 * 내 키트 폴더 그림만, 바깥 주소·남의 폴더·경로 조작은 거절, 실패하면 남는 것 없이 치움. Supabase 실호출 없음(sharp는 실제).
 */
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import {
  LIBRARY_MAX_FILE_BYTES,
  keepFromKit,
  parseKitImageUrl,
  type KitKeeper,
  type LibraryDeps,
  type LibraryRepo,
  type LibraryRow,
  type LibraryStorage,
} from "@/server/library/core";

vi.mock("server-only", () => ({}));

const ME = "0a1b2c3d-0000-4000-8000-0000000000a1";
const OTHER = "0a1b2c3d-0000-4000-8000-0000000000b2";
const BASE = "https://proj.supabase.co/storage/v1/object/public/";
const prefix = (b: string) => `${BASE}${b}/`;
const NEW = "20000000-0000-4000-8000-000000000001";

describe("parseKitImageUrl: 내 키트 폴더의 그림 주소만", () => {
  it("네 키트 보관함·하위 폴더·물음표 뒤 무시", () => {
    expect(parseKitImageUrl(`${BASE}post-images/${ME}/a1.jpg?t=1`, prefix, ME)).toMatchObject({ target: "threads", bucket: "post-images", path: `${ME}/a1.jpg`, ext: "jpg" });
    expect(parseKitImageUrl(`${BASE}insta-post-images/${ME}/x.png`, prefix, ME)).toMatchObject({ target: "insta" });
    expect(parseKitImageUrl(`${BASE}cardnews-images/${ME}/bg.webp`, prefix, ME)).toMatchObject({ target: "cardnews", ext: "webp" });
    expect(parseKitImageUrl(`${BASE}blog-post-images/${ME}/ai-auto-blog/p.jpeg`, prefix, ME)).toMatchObject({ target: "blog", path: `${ME}/ai-auto-blog/p.jpeg` });
  });
  it("남의 폴더·바깥 주소·자료실·다른 보관함·경로 조작·영상·이상한 글자는 null", () => {
    for (const u of [
      `${BASE}post-images/${OTHER}/a.jpg`,
      `https://evil.test/storage/v1/object/public/post-images/${ME}/a.jpg`,
      `${BASE}library-files/${ME}/a.jpg`,
      `${BASE}avatars/${ME}/a.jpg`,
      `${BASE}post-images/${ME}/../${OTHER}/a.jpg`,
      `${BASE}post-images/${ME}/%2e%2e/a.jpg`,
      `${BASE}post-images/${ME}/a%2Fb.jpg`,
      `${BASE}post-images/${ME}/v.mp4`,
      `${BASE}post-images/${ME}/a.heic`,
      `${BASE}post-images/${ME}`,
      `${BASE}post-images/${ME}/한글.jpg`,
      `${BASE}post-images/${ME}/%E0%A4%A.jpg`,
      `${BASE}post-images/${ME}/a/b/c/d.jpg`,
      123,
      null,
    ]) expect(parseKitImageUrl(u, prefix, ME), String(u)).toBeNull();
  });
});

function setup(opt: { insert?: "ok" | "quota"; put?: boolean; thumbPut?: boolean; update?: "ok" | "quota" | "gone"; size?: number; probe?: boolean } = {}) {
  const calls: string[] = [];
  const row = { id: NEW } as LibraryRow;
  const repo = {
    async insertPending(r: Record<string, unknown>) {
      calls.push(`insert:${JSON.stringify(r)}`);
      return opt.insert === "quota" ? { ok: false, error: { message: "LIBRARY_QUOTA_EXCEEDED" } } : { ok: true, data: row };
    },
    async update(id: string, p: Record<string, unknown>) {
      calls.push(`update:${id}:${JSON.stringify(p)}`);
      if (opt.update === "quota") return { ok: false, error: { message: "LIBRARY_QUOTA_EXCEEDED" } };
      return { ok: true, data: opt.update === "gone" ? null : row };
    },
    async remove(id: string) {
      calls.push(`remove:${id}`);
      return { ok: true, data: true };
    },
  } as unknown as LibraryRepo;
  const storage = { async remove(paths: string[]) { calls.push(`storage.remove:${paths.join(",")}`); return { ok: true, data: true }; } } as unknown as LibraryStorage;
  const deps: LibraryDeps = {
    resolveAdmin: async () => ({ ok: true, userId: ME }),
    connect: async () => ({ repo, storage }),
    now: () => new Date("2026-12-07T16:30:00Z"), // 서울 12-08 01:30
    newId: () => NEW,
  };
  const kit: KitKeeper = {
    publicPrefix: prefix,
    async downloadKit(b, p) {
      calls.push(`download:${b}:${p}`);
      return { ok: true, data: new Uint8Array(opt.size ?? 5000) };
    },
    async put(p, bytes, mime) {
      calls.push(`put:${p}:${mime}:${bytes.byteLength}`);
      const thumb = p.startsWith("thumbs/");
      return (thumb ? opt.thumbPut !== false : opt.put !== false) ? { ok: true, data: true } : { ok: false, error: { message: "x" } };
    },
    probe: async () => (opt.probe === false ? null : { width: 1440, height: 1080, thumb: new Uint8Array(900) }),
  };
  return { deps, kit, calls };
}
const URL_OK = `${BASE}insta-post-images/${ME}/s1.jpg`;

describe("keepFromKit 흐름", () => {
  it("내려받기 → 예약(일반 칸·제목 '<키트> 그림 서울 날짜'·실제 크기) → 자료실에 올림 → 미리보기 → ready+태그", async () => {
    const s = setup();
    expect(await keepFromKit(s.deps, s.kit, { url: URL_OK })).toEqual({ ok: true, id: NEW, title: "인스타 그림 2026-12-08" });
    expect(s.calls[0]).toBe(`download:insta-post-images:${ME}/s1.jpg`);
    const ins = JSON.parse(s.calls[1]!.slice("insert:".length));
    expect(ins).toEqual({ id: NEW, section: "general", ref_kind: null, title: "인스타 그림 2026-12-08", original_name: "s1.jpg", ext: "jpg", kind: "image", mime_type: "image/jpeg", byte_size: 5000, storage_path: `${NEW}.jpg`, uploaded_by: ME });
    expect(s.calls.slice(2)).toEqual([
      `put:${NEW}.jpg:image/jpeg:5000`,
      `put:thumbs/${NEW}.webp:image/webp:900`,
      `update:${NEW}:${JSON.stringify({ status: "ready", width: 1440, height: 1080, has_thumb: true, tags: ["인스타"] })}`,
    ]);
  });
  it("용량 상한(예약 때 DB 판정) → quota_exceeded, 올리기 0번", async () => {
    const s = setup({ insert: "quota" });
    expect(await keepFromKit(s.deps, s.kit, { url: URL_OK })).toEqual({ ok: false, code: "quota_exceeded" });
    expect(s.calls.some((c) => c.startsWith("put:"))).toBe(false);
  });
  it("자료실 올리기 실패 → 예약 행 지움, 미리보기 실패는 미리보기 없이 완료", async () => {
    const a = setup({ put: false });
    expect(await keepFromKit(a.deps, a.kit, { url: URL_OK })).toEqual({ ok: false, code: "storage_error" });
    expect(a.calls.at(-1)).toBe(`remove:${NEW}`);
    const b = setup({ thumbPut: false });
    expect(await keepFromKit(b.deps, b.kit, { url: URL_OK })).toMatchObject({ ok: true });
    expect(b.calls.at(-1)).toContain(`"has_thumb":false`);
  });
  it("완료 실패(상한·사라짐) → 올린 파일·미리보기·행을 모두 치움", async () => {
    for (const [update, code] of [["quota", "quota_exceeded"], ["gone", "not_found"]] as const) {
      const s = setup({ update });
      expect(await keepFromKit(s.deps, s.kit, { url: URL_OK })).toEqual({ ok: false, code });
      expect(s.calls.slice(-2)).toEqual([`storage.remove:${NEW}.jpg,thumbs/${NEW}.webp`, `remove:${NEW}`]);
    }
  });
  it("남의 폴더·바깥 주소는 invalid_input(내려받기 0번), 50MB 넘음 too_large, 못 읽는 그림 kit_unsupported(예약 0번), 관리자 아님 denied", async () => {
    const s = setup();
    expect(await keepFromKit(s.deps, s.kit, { url: `${BASE}insta-post-images/${OTHER}/s1.jpg` })).toEqual({ ok: false, code: "invalid_input" });
    expect(await keepFromKit(s.deps, s.kit, { url: "https://evil.test/a.jpg" })).toEqual({ ok: false, code: "invalid_input" });
    expect(s.calls).toEqual([]);
    const big = setup({ size: LIBRARY_MAX_FILE_BYTES + 1 });
    expect(await keepFromKit(big.deps, big.kit, { url: URL_OK })).toEqual({ ok: false, code: "too_large" });
    const bad = setup({ probe: false });
    expect(await keepFromKit(bad.deps, bad.kit, { url: URL_OK })).toEqual({ ok: false, code: "kit_unsupported" });
    expect(bad.calls.some((c) => c.startsWith("insert:"))).toBe(false);
    const n = setup();
    expect(await keepFromKit({ ...n.deps, resolveAdmin: async () => ({ ok: false, reason: "denied" }) }, n.kit, { url: URL_OK })).toEqual({ ok: false, code: "denied" });
  });
});

describe("미리보기(실제 sharp)", () => {
  it("크기 그대로, 미리보기는 긴 변 480 WebP, 깨진 파일 null", async () => {
    const { probeKitImage } = await import("@/server/library/kit-copier");
    const png = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: "#228844" } }).png().toBuffer();
    const p = await probeKitImage(png);
    expect([p?.width, p?.height]).toEqual([2000, 1000]);
    const m = await sharp(Buffer.from(p!.thumb!)).metadata();
    expect([m.format, m.width, m.height]).toEqual(["webp", 480, 240]);
    expect(await probeKitImage(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe("서버 주소·화면 소스", () => {
  it("블로그 편집기(D 2단계): 본문에서 고른 그림 주소를 따라가는 보관 단추 하나, 늘 붙여 두고 칸만 숨김", () => {
    const b = readFileSync("src/app/admin/automation/blog/_components/RichTextEditor.tsx", "utf8");
    expect(b).toContain("useEditorState({");
    expect(b).toContain("e?.isActive('image') ? e.getAttributes('image').src : null");
    expect(b).toContain("<KeepInLibrary url={selectedImageSrc} />");
    expect(b).toContain("selectedImageSrc ? 'w-[150px] shrink-0' : 'hidden'");
    // 감싸는 칸·부품에 key={selectedImageSrc}를 붙이면 그림을 바꿀 때마다 새로 만들어져 「보관됨」이 사라진다(Tester 제안 2026-12-07)
    expect(b).not.toContain("key={selectedImageSrc}");
    expect(b.split("<KeepInLibrary ")).toHaveLength(2);
  });
  it("서버 주소는 keepKitImageInLibrary에 url만 넘김", () => {
    const r = readFileSync("src/app/api/library/keep/route.ts", "utf8");
    expect(r).toContain("keepKitImageInLibrary({ url: body.url })");
  });
  it("키트 세 곳(쓰레드 그림 칸·인스타 장·카드뉴스 배경)에 하나씩, 어두운 키트는 dark", () => {
    const at = (f: string) => readFileSync(f, "utf8");
    const t = at("src/kits/threads/components/posts/PostForm.tsx");
    const i = at("src/components/kit-instagram/posts/PostForm.tsx");
    const c = at("src/app/admin/automation/instagram/cardnews/background/page.tsx");
    expect(t).toContain("<KeepInLibrary url={url} />");
    expect(i).toContain("<KeepInLibrary url={slide.imageUrl} dark />");
    expect(c).toContain("{p.imageUrl && !st?.loading && <KeepInLibrary key={p.imageUrl} url={p.imageUrl} dark />}");
    for (const s of [t, i, c]) expect(s.match(/<KeepInLibrary\b/g)).toHaveLength(1);
  });
  it("단추: 우리 보관함 그림 주소만 보임, 44px, 끝나면 자료실 보기 링크", () => {
    const k = readFileSync("src/components/library/KeepInLibrary.tsx", "utf8");
    const css = readFileSync("src/components/library/KeepInLibrary.module.css", "utf8");
    expect(k).toContain("✓ 자료실에 보관됨");
    expect(k).toContain('href="/admin/library"');
    expect(css).toMatch(/\.btn \{[^}]*min-height: 44px/);
  });
});

describe("R2: 보관 표시는 그 그림 주소에만(키트가 순서 번호 key를 써도)", () => {
  const A = `${BASE}post-images/${ME}/a.jpg`;
  const B = `${BASE}post-images/${ME}/b.jpg`;
  it("그림 1 보관 뒤 지워서 같은 자리에 그림 2가 오면 '보관됨'이 아니라 단추", async () => {
    const { KEEP_START, keepDone, keepStart, keepView } = await import("@/components/library/KeepInLibrary");
    const s = keepDone(keepStart(KEEP_START, A), A);
    expect(keepView(A, s).mode).toBe("done");
    expect(keepView(B, s)).toEqual({ mode: "idle", error: null });
  });
  it("그림 바꾸기 중 늦게 끝난 요청은 원래 그림에만 붙음, 오류도 그 그림에만", async () => {
    const { KEEP_START, keepDone, keepFail, keepStart, keepView } = await import("@/components/library/KeepInLibrary");
    const busy = keepStart(KEEP_START, A);
    expect(keepView(A, busy).mode).toBe("busy");
    expect(keepView(B, busy).mode).toBe("idle"); // 바뀐 그림은 '보관 중'이 아님
    const late = keepDone(busy, A);
    expect(keepView(B, late).mode).toBe("idle");
    expect(keepView(A, late).mode).toBe("done"); // 다시 그림 1로 돌아오면 보관됨
    const failed = keepFail(keepStart(KEEP_START, A), A, "용량이 모자랍니다");
    expect(keepView(A, failed)).toEqual({ mode: "idle", error: "용량이 모자랍니다" });
    expect(keepView(B, failed).error).toBeNull();
    expect(keepView(A, keepStart(failed, A)).error).toBeNull(); // 다시 누르면 오류 지움
  });
  it("부품은 누른 순간의 주소로 요청·결과를 묶음, 키트 파일 key는 그대로", () => {
    const k = readFileSync("src/components/library/KeepInLibrary.tsx", "utf8");
    expect(k).toContain("const target = url;");
    expect(k).toContain("setS((p) => keepDone(p, target));");
    expect(k).toContain("const view = keepView(url, s);");
  });
});
