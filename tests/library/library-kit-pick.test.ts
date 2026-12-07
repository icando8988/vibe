/**
 * 묶음 B: 자료실 그림을 키트로 가져가기(core.copyToKit + kit-copier 변환 + 서버 주소 + 키트 네 곳 단추).
 * 주인님 결정 2026-12-07: 같은 계정 자료만, 키트 공개 보관함 <본인>/library/로 서버 복사.
 */
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import {
  LIBRARY_ERROR_TEXT,
  LIBRARY_KIT_TARGETS,
  LIBRARY_TYPES,
  copyToKit,
  isKitTarget,
  kitCopyPath,
  kitUsable,
  type KitCopier,
  type LibraryDeps,
  type LibraryRepo,
  type LibraryRow,
} from "@/server/library/core";

vi.mock("server-only", () => ({}));

const ME = "00000000-0000-4000-8000-0000000000a1";
const OTHER = "00000000-0000-4000-8000-0000000000b2";
const ID = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function row(over: Partial<LibraryRow> = {}): LibraryRow {
  const id = over.id ?? ID(1);
  const ext = over.ext ?? "png";
  return {
    id, status: "ready", section: "general", ref_kind: null, title: "사진", description: "", tags: [], original_name: `사진.${ext}`,
    ext, kind: LIBRARY_TYPES[ext]!.kind, mime_type: LIBRARY_TYPES[ext]!.mime, byte_size: 1000, width: null, height: null,
    storage_path: `${id}.${ext}`, has_thumb: false, uploaded_by: ME, created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z", ready_at: "2026-12-01T00:00:00.000Z", deleted_at: null, ...over,
  };
}

function setup(rows: LibraryRow[], opt: { download?: boolean; convert?: boolean; upload?: boolean } = {}) {
  const calls: string[] = [];
  const repo = {
    async get(id: string) {
      calls.push(`get:${id}`);
      const r = rows.find((x) => x.id === id);
      return { ok: true as const, data: r ? { ...r } : null };
    },
  } as unknown as LibraryRepo;
  const deps: LibraryDeps = {
    resolveAdmin: async () => ({ ok: true, userId: ME }),
    connect: async () => ({ repo, storage: {} as never }),
    now: () => new Date("2026-12-07T00:00:00Z"),
    newId: () => "new-id",
  };
  const kit: KitCopier = {
    async download(path) {
      calls.push(`download:${path}`);
      return opt.download === false ? { ok: false, error: { message: "x" } } : { ok: true, data: new Uint8Array([1, 2, 3]) };
    },
    async convert(target, _b, mime) {
      calls.push(`convert:${target}:${mime}`);
      return opt.convert === false ? null : { bytes: new Uint8Array([9]), mime: target === "cardnews" ? "image/webp" : "image/jpeg", ext: target === "cardnews" ? "webp" : "jpg" };
    },
    async upload(bucket, path, img) {
      calls.push(`upload:${bucket}:${path}:${img.mime}`);
      return opt.upload === false ? { ok: false, error: { message: "x" } } : { ok: true, data: true };
    },
    publicUrl: (bucket, path) => `https://s.test/public/${bucket}/${path}`,
  };
  return { deps, kit, calls };
}

describe("copyToKit 흐름", () => {
  it("키트 네 곳 → 각 공개 보관함의 키트 원래 경로(<본인>/<새 id>, 블로그는 <본인>/ai-auto-blog/<새 id>), 공개 주소를 돌려줌", async () => {
    const want = { threads: "post-images", insta: "insta-post-images", cardnews: "cardnews-images", blog: "blog-post-images" } as const;
    expect(Object.fromEntries(Object.entries(LIBRARY_KIT_TARGETS).map(([k, v]) => [k, v.bucket]))).toEqual(want);
    for (const target of Object.keys(want) as (keyof typeof want)[]) {
      const s = setup([row()]);
      const ext = target === "cardnews" ? "webp" : "jpg";
      const path = target === "blog" ? `${ME}/ai-auto-blog/new-id.${ext}` : `${ME}/new-id.${ext}`;
      expect(await copyToKit(s.deps, s.kit, { id: ID(1), target })).toEqual({ ok: true, url: `https://s.test/public/${want[target]}/${path}` });
      expect(s.calls).toEqual([`get:${ID(1)}`, `download:${ID(1)}.png`, `convert:${target}:image/png`, `upload:${want[target]}:${path}:image/${ext === "jpg" ? "jpeg" : "webp"}`]);
    }
  });
  it("남의 자료·주인 빈 자료·없는 자료·휴지통·올리는 중은 '없음', 내려받기 0번", async () => {
    for (const r of [row({ uploaded_by: OTHER }), row({ uploaded_by: null }), row({ deleted_at: "2026-12-05T00:00:00Z" }), row({ status: "pending", ready_at: null })]) {
      const s = setup([r]);
      expect(await copyToKit(s.deps, s.kit, { id: ID(1), target: "insta" })).toEqual({ ok: false, code: "not_found" });
      expect(s.calls.filter((c) => !c.startsWith("get:"))).toEqual([]);
    }
    const s = setup([]);
    expect(await copyToKit(s.deps, s.kit, { id: ID(1), target: "insta" })).toEqual({ ok: false, code: "not_found" });
  });
  it("그림이 아니거나 heic면 kit_unsupported(내려받기 0번), 변환 실패도 kit_unsupported(올리기 0번)", async () => {
    for (const ext of ["heic", "pdf", "mp4", "mp3", "zip", "gpx"]) {
      const s = setup([row({ ext })]);
      expect(await copyToKit(s.deps, s.kit, { id: ID(1), target: "blog" }), ext).toEqual({ ok: false, code: "kit_unsupported" });
      expect(s.calls.some((c) => c.startsWith("download:"))).toBe(false);
    }
    const s = setup([row()], { convert: false });
    expect(await copyToKit(s.deps, s.kit, { id: ID(1), target: "blog" })).toEqual({ ok: false, code: "kit_unsupported" });
    expect(s.calls.some((c) => c.startsWith("upload:"))).toBe(false);
    expect(LIBRARY_ERROR_TEXT.kit_unsupported).toContain("jpg·png·webp");
  });
  it("모르는 키트·id 모양 아님은 invalid_input, 내려받기·올리기 실패는 storage_error, 관리자 아님은 denied", async () => {
    const s = setup([row()]);
    expect(await copyToKit(s.deps, s.kit, { id: ID(1), target: "facebook" })).toEqual({ ok: false, code: "invalid_input" });
    expect(await copyToKit(s.deps, s.kit, { id: ID(1), target: "__proto__" })).toEqual({ ok: false, code: "invalid_input" });
    expect(await copyToKit(s.deps, s.kit, { id: "../x", target: "insta" })).toEqual({ ok: false, code: "invalid_input" });
    const d = setup([row()], { download: false });
    expect(await copyToKit(d.deps, d.kit, { id: ID(1), target: "insta" })).toEqual({ ok: false, code: "storage_error" });
    const u = setup([row()], { upload: false });
    expect(await copyToKit(u.deps, u.kit, { id: ID(1), target: "insta" })).toEqual({ ok: false, code: "storage_error" });
    const n = setup([row()]);
    expect(await copyToKit({ ...n.deps, resolveAdmin: async () => ({ ok: false, reason: "denied" }) }, n.kit, { id: ID(1), target: "insta" })).toEqual({ ok: false, code: "denied" });
  });
  it("가져갈 수 있는 그림 판정", () => {
    expect(["jpg", "jpeg", "png", "webp"].every((ext) => kitUsable({ kind: "image", ext }))).toBe(true);
    expect(kitUsable({ kind: "image", ext: "heic" })).toBe(false);
    expect(kitUsable({ kind: "document", ext: "pdf" })).toBe(false);
    expect(isKitTarget("toString")).toBe(false);
  });
});

describe("변환(실제 sharp)", () => {
  it("인스타·쓰레드·블로그는 JPEG 긴 변 1440 이하, 카드뉴스는 WebP, 못 읽는 파일은 null", async () => {
    const { convertForKit } = await import("@/server/library/kit-copier");
    const png = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: "#3366cc" } }).png().toBuffer();
    for (const t of ["insta", "threads", "blog"] as const) {
      const out = await convertForKit(t, png, "image/png");
      expect(out).toMatchObject({ mime: "image/jpeg", ext: "jpg" });
      const m = await sharp(Buffer.from(out!.bytes)).metadata();
      expect([m.format, m.width, m.height]).toEqual(["jpeg", 1440, 720]);
    }
    const cn = await convertForKit("cardnews", png, "image/png");
    expect(cn).toMatchObject({ mime: "image/webp", ext: "webp" });
    expect((await sharp(Buffer.from(cn!.bytes)).metadata()).format).toBe("webp");
    expect(await convertForKit("insta", new Uint8Array([1, 2, 3, 4]), "image/png")).toBeNull();
    expect(await convertForKit("cardnews", new Uint8Array([1, 2, 3, 4]), "image/png")).toBeNull(); // 원본을 그대로 올리지 않음
  });
});

describe("서버 주소·키트 화면 소스", () => {
  const route = readFileSync("src/app/api/library/pick/route.ts", "utf8");
  it("서버 주소: 목록은 그림 형식만·가져갈 수 있는지 표시, 복사는 copyLibraryItemToKit만", () => {
    expect(route).toContain(`listLibraryItems({ tab: "all", format: doc ? "document" : "image"`);
    expect(route).toContain("usable: doc ? docUsable(i) : kitUsable(i)");
    expect(route).toContain("copyLibraryItemToKit({ id: body.id, target: body.target })");
    expect(route).not.toMatch(/storagePath|storage_path/); // 비공개 경로를 화면에 내보내지 않음
  });
  it("키트 네 곳에 단추 하나씩, 각자 원래 '주소 받아 넣기' 처리로 넘김", () => {
    const at = (f: string) => readFileSync(f, "utf8");
    expect(at("src/kits/threads/components/posts/PostForm.tsx")).toContain(`target="threads"`);
    expect(at("src/components/kit-instagram/posts/PostForm.tsx")).toContain(`target="insta"`);
    expect(at("src/app/admin/automation/instagram/cardnews/background/page.tsx")).toContain(`<LibraryPicker target="cardnews" label="📚 자료실 그림으로 배경" disabled={st?.loading} onPicked={(url) => addPhoto(p.id, url)} />`);
    expect(at("src/app/admin/automation/blog/_components/RichTextEditor.tsx")).toContain(`onPicked={(url) => editor.chain().focus().setImage({ src: url }).run()}`);
    for (const f of ["src/kits/threads/components/posts/PostForm.tsx", "src/components/kit-instagram/posts/PostForm.tsx", "src/app/admin/automation/instagram/cardnews/background/page.tsx", "src/app/admin/automation/blog/_components/RichTextEditor.tsx"]) {
      // 그림 고르기만 센다(쓰레드 글쓰기에는 묶음 C 2단계의 문서 고르기 target="doc"이 따로 있음)
      expect(at(f).match(/<LibraryPicker\s+target="(?!doc")/g), f).toHaveLength(1);
    }
  });
  it("고르기 창: 44px 단추, 서명 주소 그림, 넣을 수 없는 그림은 막고 이유 표시", () => {
    const c = readFileSync("src/components/library/LibraryPicker.tsx", "utf8");
    const css = readFileSync("src/components/library/LibraryPicker.module.css", "utf8");
    expect(c).toContain("disabled={!item.usable || busyId !== null}");
    expect(c).toContain("는 못 ${doc ? \"씀\" : \"넣음\"}");
    expect(css).toContain(".open { display: inline-flex; align-items: center; min-height: 44px;");
    expect(css).toContain(".x { width: 44px; height: 44px;");
  });
});

describe("복사본이 키트 정리 대상 경로에 놓임(R2, Tester 보완: 정리 규칙은 그대로)", () => {
  const SUPA = "https://proj.supabase.co";
  const UID = "0a1b2c3d-0000-4000-8000-0000000000a1";
  const pub = (bucket: string, path: string) => `${SUPA}/storage/v1/object/public/${bucket}/${path}`;
  const OLD = "2026-10-01T00:00:00.000Z";
  const NOW = new Date("2026-12-07T00:00:00.000Z").getTime();

  it("쓰레드: 계정 폴더 바로 아래 파일(정리 작업이 훑는 깊이) + 30일 지난·안 쓰는 그림으로 지워짐", async () => {
    const { postImagePath, expiredUnreferenced } = await import("@/kits/threads/lib/postImageCleanup");
    const path = kitCopyPath("threads", UID, "abc", "jpg");
    expect(path.split("/")).toHaveLength(2); // postImageCleanup은 list(<계정>) 결과의 파일만 본다(하위 폴더 X)
    expect(postImagePath(pub("post-images", path))).toBe(path);
    expect(expiredUnreferenced([{ path, createdAt: OLD }], new Set(), NOW)).toEqual([path]);
  });
  it("블로그: <계정>/ai-auto-blog/ 아래 → 정리 작업의 본문 주소 규칙에 그대로 잡힘", () => {
    const src = readFileSync("src/app/api/automation/blog/cron/cleanup-images/route.ts", "utf8");
    const lit = src.match(/const BLOG_IMAGE_PATH = \/(.+)\/gi/)?.[1];
    expect(lit).toBeTruthy();
    const re = new RegExp(lit!, "gi");
    const path = kitCopyPath("blog", UID, "abc", "jpg");
    const m = [...`<p><img src="${pub("blog-post-images", path)}"></p>`.matchAll(re)];
    expect(m.map((x) => x[1])).toEqual([path]);
    expect(src).toContain("ai-auto-blog"); // 정리 규칙을 넓히지 않음
  });
  it("카드뉴스: 프로젝트를 지우거나 이력에서 밀려나면 지울 경로로 잡힘(collectImagePaths)", async () => {
    const { collectImagePaths } = await import("@/server/kit-instagram/lib/cardnews/sanitize");
    const path = kitCopyPath("cardnews", UID, "abc", "webp");
    const data = { pages: [{ imageUrl: pub("cardnews-images", path), imageUrls: [] }] } as unknown as Parameters<typeof collectImagePaths>[0];
    expect(collectImagePaths(data, SUPA, UID)).toEqual([path]);
  });
  it("인스타: 장·첨부를 지울 때 <계정>/로 시작하는 경로만 지우는 규칙에 맞음", () => {
    const path = kitCopyPath("insta", UID, "abc", "jpg");
    expect(path.startsWith(`${UID}/`)).toBe(true);
    for (const f of ["src/server/kit-instagram/lib/actions/upload.ts", "src/server/kit-instagram/lib/actions/slides.ts"]) {
      expect(readFileSync(f, "utf8"), f).toMatch(/startsWith\(`\$\{user\.id\}\/`\)/);
    }
    expect(path.split("/")).toHaveLength(2); // 피드 무료 사진과 같은 깊이
  });
  it("어느 키트도 library/ 같은 따로 폴더를 쓰지 않음", () => {
    for (const t of Object.keys(LIBRARY_KIT_TARGETS) as (keyof typeof LIBRARY_KIT_TARGETS)[]) expect(kitCopyPath(t, UID, "x", "jpg")).not.toContain("/library/");
  });
});
