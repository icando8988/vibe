/**
 * 글감 2단계: pdf·docx·pptx·xlsx 글자 뽑기(Claude-master msg_77259f6d6565 승인 — unpdf 2.2.3·상한 20MB·앞 20쪽·4,000자·15초·zip 풀린 크기 20MB).
 * 실제 jszip·unpdf로 진짜 파일을 만들어 읽는다(네트워크·Supabase 없음).
 */
import JSZip from "jszip";
import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import {
  LIBRARY_DOC_MAX_BYTES,
  LIBRARY_DOC_RICH_MAX_BYTES,
  LIBRARY_ERROR_TEXT,
  LIBRARY_TYPES,
  docFailNote,
  docUsable,
  readDocText,
  type LibraryDeps,
  type LibraryRepo,
  type LibraryRow,
} from "@/server/library/core";

vi.mock("server-only", () => ({}));

const ME = "00000000-0000-4000-8000-0000000000a1";
const DOC = "10000000-0000-4000-8000-000000000001";

async function office(files: Record<string, string>): Promise<Uint8Array> {
  const z = new JSZip();
  for (const [p, c] of Object.entries(files)) z.file(p, c);
  return z.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
const W = (body: string) => `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>${body}</w:body></w:document>`;

/** 글자 한 줄씩 들어간 쪽들로 된 최소 PDF(xref 위치를 계산해 만든다). 빈 문자열 쪽은 글자 없음(스캔본 흉내). */
/**
 * zip 하나를 손으로 만든다. declared를 주면 지역 머리·중앙 디렉터리의 "풀린 크기" 칸에 거짓 값을 적는다(zip 폭탄 흉내, Tester R2).
 * raw는 deflate로 압축해 넣고, crc는 실제 내용의 값.
 */
function rawZip(name: string, raw: Buffer, declared?: number): Uint8Array {
  const data = deflateRawSync(raw, { level: 9 });
  const crc = crc32(raw);
  const size = declared ?? raw.length;
  const nm = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(nm.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(size, 24);
  central.writeUInt16LE(nm.length, 28);
  const cdOffset = local.length + nm.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + nm.length, 12);
  end.writeUInt32LE(cdOffset, 16);
  return new Uint8Array(Buffer.concat([local, nm, data, central, nm, end]));
}

/** encrypt면 표준 암호 처리기(R2) 사전을 붙인다 — 빈 사용자 암호가 맞지 않게 U 값을 아무렇게나 둬서 pdf.js가 암호를 요구한다. */
function pdf(pages: string[], encrypt = false): Uint8Array {
  const objs: string[] = [];
  const n = pages.length;
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  const font = 3 + n * 2;
  pages.forEach((t, i) => {
    const stream = t ? `BT /F1 12 Tf 72 720 Td (${t}) Tj ET` : "";
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const hex32 = (c: string) => `<${c.repeat(64)}>`;
  if (encrypt) objs.push(`<< /Filter /Standard /V 1 /R 2 /O ${hex32("1")} /U ${hex32("2")} /P -4 >>`);
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  const enc = encrypt ? ` /Encrypt ${objs.length} 0 R /ID [${hex32("a")} ${hex32("a")}]` : "";
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R${enc} >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

describe("doc-extract: 형식별 글자 뽑기(실제 jszip·unpdf)", () => {
  it("docx: 문단마다 줄바꿈, 탭·줄바꿈 표시, XML 글자 풀기(&amp; &#44032;)", async () => {
    const { extractDocText } = await import("@/server/library/doc-extract");
    const bytes = await office({ "word/document.xml": W(`<w:p><w:r><w:t>몽골 &amp; 초원</w:t></w:r><w:r><w:tab/><w:t xml:space="preserve"> 1,200km</w:t></w:r></w:p><w:p><w:r><w:t>&#44032;&#xB098;</w:t><w:br/><w:t>끝</w:t></w:r></w:p>`) });
    expect(await extractDocText("docx", bytes)).toEqual({ ok: true, text: "몽골 & 초원  1,200km\n가나\n끝" });
  });
  it("pptx: 슬라이드 번호 순(10이 2 뒤), 슬라이드 사이 빈 줄", async () => {
    const { extractDocText } = await import("@/server/library/doc-extract");
    const s = (t: string) => `<p:sld xmlns:a="x" xmlns:p="y"><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`;
    const bytes = await office({ "ppt/slides/slide10.xml": s("열"), "ppt/slides/slide2.xml": s("둘"), "ppt/slides/slide1.xml": s("하나") });
    expect(await extractDocText("pptx", bytes)).toEqual({ ok: true, text: "하나\n\n둘\n\n열" });
  });
  it("xlsx: 공유 글자 칸마다 한 줄", async () => {
    const { extractDocText } = await import("@/server/library/doc-extract");
    const bytes = await office({ "xl/sharedStrings.xml": `<sst xmlns="x"><si><t>날짜</t></si><si><r><t>울란</t></r><r><t>바토르</t></r></si></sst>` });
    expect(await extractDocText("xlsx", bytes)).toEqual({ ok: true, text: "날짜\n울란바토르" });
  });
  it("zip 폭탄: 풀린 XML 20MB 넘으면 too_big(압축은 작아도)", async () => {
    const { extractDocText, DOC_EXTRACT_MAX_XML_BYTES } = await import("@/server/library/doc-extract");
    const bytes = await office({ "word/document.xml": W(`<w:p><w:r><w:t>${"가".repeat(Math.ceil(DOC_EXTRACT_MAX_XML_BYTES / 3) + 10)}</w:t></w:r></w:p>`) });
    expect(bytes.byteLength).toBeLessThan(1024 * 1024);
    expect(await extractDocText("docx", bytes)).toEqual({ ok: false, reason: "too_big" });
  });
  it("거짓 크기 zip(실제 120MB를 1,000바이트라고 적음): 실제 풀린 바이트를 세다 20MB에서 멈춤, 빠르고 메모리 안 늘어남", async () => {
    const { extractDocText } = await import("@/server/library/doc-extract");
    let bytes: Uint8Array | null = rawZip("word/document.xml", Buffer.alloc(120 * 1024 * 1024, 0x61), 1000);
    expect(bytes.byteLength).toBeLessThan(1024 * 1024);
    const z = bytes;
    bytes = null;
    const before = process.memoryUsage().rss;
    const t0 = Date.now();
    expect(await extractDocText("docx", z)).toEqual({ ok: false, reason: "too_big" });
    const grew = (process.memoryUsage().rss - before) / 1024 / 1024;
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(grew).toBeLessThan(60); // 고치기 전 실측 +74MB(120MB를 끝까지 풂)
  }, 30_000);
  it("거짓 크기 zip(실제는 작고 머리 값만 다름): jszip 크기 불일치 예외도 밖으로 안 던지고 unreadable", async () => {
    const { extractDocText } = await import("@/server/library/doc-extract");
    const xml = Buffer.from(W(`<w:p><w:r><w:t>${"초원 ".repeat(20000)}</w:t></w:r></w:p>`));
    await expect(extractDocText("docx", rawZip("word/document.xml", xml, 1000))).resolves.toEqual({ ok: false, reason: "unreadable" });
    // 같은 방식으로 정직하게 만든 zip은 읽힘(도우미 자체 확인)
    const ok = await extractDocText("docx", rawZip("word/document.xml", xml));
    expect(ok.ok && ok.text.startsWith("초원")).toBe(true);
  });
  it("extractDocText pptx: 장마다 8MB(글자는 짧고 XML만 큼) 3장 합계 24MB는 too_big, 2장 16MB는 읽힘(Tester 제안)", async () => {
    const { extractDocText } = await import("@/server/library/doc-extract");
    const pad = "x".repeat(8 * 1024 * 1024);
    const s = (t: string) => `<p:sld xmlns:a="x" xmlns:p="y"><a:p><a:r><a:t>${t}</a:t></a:r></a:p><!--${pad}--></p:sld>`;
    const three = await office({ "ppt/slides/slide1.xml": s("하나"), "ppt/slides/slide2.xml": s("둘"), "ppt/slides/slide3.xml": s("셋") });
    expect(await extractDocText("pptx", three)).toEqual({ ok: false, reason: "too_big" });
    const two = await office({ "ppt/slides/slide1.xml": s("하나"), "ppt/slides/slide2.xml": s("둘") });
    expect(await extractDocText("pptx", two)).toEqual({ ok: true, text: "하나\n\n둘" });
  }, 30_000);
  it("pptx 여러 장 합계도 20MB 예산(장마다 15MB면 둘째 장에서 멈춤)", async () => {
    const { readCounted } = await import("@/server/library/doc-extract");
    const z = await JSZip.loadAsync(await office({ "a.xml": "x".repeat(15 * 1024 * 1024) }));
    const first = await readCounted(z.file("a.xml")!, 20 * 1024 * 1024);
    expect(first.ok && first.bytes.length).toBe(15 * 1024 * 1024);
    expect(await readCounted(z.file("a.xml")!, 20 * 1024 * 1024 - 15 * 1024 * 1024)).toEqual({ ok: false, reason: "too_big" });
  });
  it("깨진 zip·빈 문서·대상 XML 없음", async () => {
    const { extractDocText } = await import("@/server/library/doc-extract");
    expect(await extractDocText("docx", new Uint8Array([1, 2, 3]))).toEqual({ ok: false, reason: "unreadable" });
    expect(await extractDocText("docx", await office({ "word/document.xml": W("<w:p></w:p>") }))).toEqual({ ok: false, reason: "no_text" });
    expect(await extractDocText("xlsx", await office({ "x.xml": "<a/>" }))).toEqual({ ok: false, reason: "no_text" });
    expect(await extractDocText("pptx", await office({ "x.xml": "<a/>" }))).toEqual({ ok: false, reason: "unreadable" });
    expect(await extractDocText("hwp", new Uint8Array([1]))).toEqual({ ok: false, reason: "unreadable" });
  });
  it("pdf: 쪽마다 글자, 앞 20쪽까지만, 글자 없는 pdf는 no_text, 깨진 pdf는 unreadable", async () => {
    const { extractDocText } = await import("@/server/library/doc-extract");
    expect(await extractDocText("pdf", pdf(["Mongolia steppe 1200 km", "Day two Ulaanbaatar"]))).toEqual({ ok: true, text: "Mongolia steppe 1200 km\n\nDay two Ulaanbaatar" });
    const many = await extractDocText("pdf", pdf(Array.from({ length: 22 }, (_, i) => `Page ${i + 1}`)));
    expect(many.ok && many.text.split("\n\n")).toEqual(Array.from({ length: 20 }, (_, i) => `Page ${i + 1}`));
    expect(await extractDocText("pdf", pdf(["", ""]))).toEqual({ ok: false, reason: "no_text" });
    expect(await extractDocText("pdf", new TextEncoder().encode("%PDF-1.4 broken"))).toEqual({ ok: false, reason: "unreadable" });
    expect(await extractDocText("pdf", pdf(["secret"], true))).toEqual({ ok: false, reason: "encrypted" });
  }, 30_000);
  it("시간 제한: 넘으면 timeout", async () => {
    const { withTimeout, DOC_EXTRACT_TIMEOUT_MS } = await import("@/server/library/doc-extract");
    expect(DOC_EXTRACT_TIMEOUT_MS).toBe(15_000);
    expect(await withTimeout(new Promise(() => {}), 5)).toEqual({ ok: false, reason: "timeout" });
    expect(await withTimeout(Promise.resolve({ ok: true, text: "빠름" }), 1000)).toEqual({ ok: true, text: "빠름" });
  });
});

function row(over: Partial<LibraryRow> = {}): LibraryRow {
  const ext = over.ext ?? "docx";
  return {
    id: DOC, status: "ready", section: "general", ref_kind: null, title: "여행 계획", description: "", tags: [], original_name: `a.${ext}`,
    ext, kind: LIBRARY_TYPES[ext]!.kind, mime_type: LIBRARY_TYPES[ext]!.mime, byte_size: 1000, width: null, height: null,
    storage_path: `${DOC}.${ext}`, has_thumb: false, uploaded_by: ME, created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z", ready_at: "2026-12-01T00:00:00.000Z", deleted_at: null, ...over,
  };
}
function deps(r: LibraryRow): LibraryDeps {
  const repo = { get: async () => ({ ok: true as const, data: r }) } as unknown as LibraryRepo;
  return { resolveAdmin: async () => ({ ok: true, userId: ME }), connect: async () => ({ repo, storage: {} as never }), now: () => new Date(), newId: () => "n" };
}
const dl = async () => ({ ok: true as const, data: new Uint8Array([7]) });

describe("core.readDocText: 글자 뽑기 연결", () => {
  it("pdf·docx·pptx·xlsx → extract(형식, 바이트) 결과를 정리해 4,000자로", async () => {
    for (const ext of ["pdf", "docx", "pptx", "xlsx"]) {
      const seen: unknown[] = [];
      const r = await readDocText(deps(row({ ext })), dl, { id: DOC }, async (e, b) => (seen.push([e, b.length]), { ok: true, text: `﻿${"가".repeat(5000)}` }));
      expect(r.ok && Array.from(r.text).length).toBe(4000);
      expect(seen).toEqual([[ext, 1]]);
    }
  });
  it("글자 없음 → doc_no_text, 너무 큼·시간 초과·못 읽음 → doc_unreadable, 공백만 → doc_no_text", async () => {
    const at = (reason: string) => readDocText(deps(row()), dl, { id: DOC }, async () => ({ ok: false, reason }));
    expect(await at("no_text")).toEqual({ ok: false, code: "doc_no_text" });
    for (const r of ["too_big", "timeout", "unreadable"]) expect(await at(r)).toEqual({ ok: false, code: "doc_unreadable" });
    expect(await readDocText(deps(row()), dl, { id: DOC }, async () => ({ ok: true, text: "  \n " }))).toEqual({ ok: false, code: "doc_no_text" });
    // R2: 암호 문서는 따로 안내, 뽑기 함수가 예외를 던져도 밖으로 안 새고 doc_unreadable
    expect(await at("encrypted")).toEqual({ ok: false, code: "doc_encrypted" });
    expect(docFailNote("doc_encrypted")).toContain("암호가 걸린 문서");
    expect(await readDocText(deps(row()), dl, { id: DOC }, async () => { throw new Error("Bug : uncompressed data size mismatch"); })).toEqual({ ok: false, code: "doc_unreadable" });
  });
  it("뽑기 함수가 없으면 새 형식은 doc_unsupported(내려받기 0번), txt·md는 뽑기 함수 안 부름", async () => {
    let n = 0;
    const count = async () => (n++, { ok: true as const, data: new Uint8Array([97]) });
    expect(await readDocText(deps(row({ ext: "pdf" })), count, { id: DOC })).toEqual({ ok: false, code: "doc_unsupported" });
    expect(n).toBe(0);
    let called = 0;
    expect(await readDocText(deps(row({ ext: "md" })), count, { id: DOC }, async () => (called++, { ok: true, text: "x" }))).toMatchObject({ ok: true, text: "a" });
    expect(called).toBe(0);
  });
  it("크기 상한: txt·md 2MB, 새 형식 20MB, hwp는 계속 안 됨, 안내 문구는 세 가지만", () => {
    expect(docUsable({ kind: "document", ext: "pdf", byteSize: LIBRARY_DOC_RICH_MAX_BYTES })).toBe(true);
    expect(docUsable({ kind: "document", ext: "pdf", byteSize: LIBRARY_DOC_RICH_MAX_BYTES + 1 })).toBe(false);
    expect(docUsable({ kind: "document", ext: "md", byteSize: LIBRARY_DOC_MAX_BYTES + 1 })).toBe(false);
    expect(docUsable({ kind: "document", ext: "hwp", byteSize: 10 })).toBe(false);
    expect(LIBRARY_ERROR_TEXT.doc_unsupported).toContain("hwp는 아직 안 됨");
    expect(docFailNote("doc_no_text")).toContain("스캔한 PDF");
    expect(docFailNote("not_found")).toBeNull();
    expect(docFailNote("denied")).toBeNull();
  });
});
