/**
 * 자료실 문서 글자 뽑기(server-only) — 글감 2단계(Claude-master msg_77259f6d6565 승인 2026-12-07).
 * docx·pptx·xlsx: 이미 있는 jszip으로 zip 안 XML의 글자만 모은다(새 꾸러미 없음).
 * pdf: unpdf 2.2.3(MIT, pdf.js 서버리스 묶음)으로 앞 20쪽까지만.
 * 안전장치: 실제로 풀리는 XML 바이트를 세어 합계 20MB 넘으면 그 자리에서 멈춤(zip 머리의 크기 값은 믿지 않음 — R2, Tester 2026-12-07),
 * 15초 넘으면 중단, 글자는 4,000자에서 멈춤(호출 쪽 docText가 다시 자름), 어떤 예외도 밖으로 던지지 않음.
 */
import "server-only";
import JSZip from "jszip";

export const DOC_EXTRACT_MAX_PAGES = 20;
export const DOC_EXTRACT_MAX_XML_BYTES = 20 * 1024 * 1024;
export const DOC_EXTRACT_TIMEOUT_MS = 15_000;
const ENOUGH_CHARS = 4000;

export type ExtractReason = "no_text" | "encrypted" | "unreadable" | "too_big" | "timeout";
export type ExtractResult = { ok: true; text: string } | { ok: false; reason: ExtractReason };

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** XML 글자 풀기(&amp; &#44032; &#xAC00;) */
export function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e[0] !== "#") return ENTITY[e] ?? "";
    const n = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });
}

/** 문단 끝은 줄바꿈, 글자 칸(<w:t>·<a:t>·<t>)만 모은다. 탭·줄바꿈 표시는 공백·줄바꿈으로. */
export function xmlText(xml: string, ns: "w" | "a" | ""): string {
  const p = ns ? `${ns}:` : "";
  const out: string[] = [];
  const re = new RegExp(`<${p}t(?:\\s[^>]*)?>([^<]*)</${p}t>|</${p}p>|<${p}(?:tab|br)\\s*/>`, "g");
  for (const m of xml.matchAll(re)) {
    if (m[1] !== undefined) out.push(unescapeXml(m[1]));
    else if (m[0].startsWith("</")) out.push("\n");
    else out.push(m[0].includes("tab") ? " " : "\n");
  }
  return out.join("").replace(/\n{3,}/g, "\n\n").trim();
}

type Stream = {
  on(event: "data", cb: (chunk: Uint8Array) => void): Stream;
  on(event: "error", cb: (e: unknown) => void): Stream;
  on(event: "end", cb: () => void): Stream;
  resume(): Stream;
  pause(): Stream;
};

/**
 * zip 안 파일 하나를 실제로 풀면서 바이트를 센다. budget을 넘는 순간 멈추고 too_big.
 * jszip의 크기 불일치 오류 같은 예외는 unreadable로.
 */
export function readCounted(f: JSZip.JSZipObject, budget: number): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; reason: "too_big" | "unreadable" }> {
  return new Promise((resolve) => {
    const chunks: Uint8Array[] = [];
    let n = 0;
    let settled = false;
    const finish = (r: { ok: true; bytes: Uint8Array } | { ok: false; reason: "too_big" | "unreadable" }) => {
      if (settled) return;
      settled = true;
      resolve(r);
    };
    let s: Stream;
    try {
      s = (f as unknown as { internalStream(type: "uint8array"): Stream }).internalStream("uint8array");
    } catch {
      finish({ ok: false, reason: "unreadable" });
      return;
    }
    s.on("data", (chunk) => {
      if (settled) return;
      n += chunk.length;
      if (n > budget) {
        s.pause();
        chunks.length = 0;
        finish({ ok: false, reason: "too_big" });
        return;
      }
      chunks.push(chunk);
    });
    s.on("error", () => finish({ ok: false, reason: "unreadable" }));
    s.on("end", () => {
      const out = new Uint8Array(n);
      let o = 0;
      for (const c of chunks) {
        out.set(c, o);
        o += c.length;
      }
      finish({ ok: true, bytes: out });
    });
    s.resume();
  });
}

async function officeText(ext: "docx" | "pptx" | "xlsx", bytes: Uint8Array): Promise<ExtractResult> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const paths =
      ext === "docx"
        ? ["word/document.xml"]
        : ext === "xlsx"
          ? ["xl/sharedStrings.xml"]
          : Object.keys(zip.files)
              .map((n) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(n))
              .filter((m): m is RegExpExecArray => !!m)
              .sort((a, b) => Number(a[1]) - Number(b[1]))
              .slice(0, DOC_EXTRACT_MAX_PAGES)
              .map((m) => m[0]);
    const ns = ext === "docx" ? "w" : ext === "pptx" ? "a" : "";
    const decoder = new TextDecoder("utf-8");
    const parts: string[] = [];
    let chars = 0;
    let budget = DOC_EXTRACT_MAX_XML_BYTES; // 파일 여러 개(슬라이드) 합계 기준
    for (const path of paths) {
      const f = zip.file(path);
      if (!f) continue;
      const r = await readCounted(f, budget);
      if (!r.ok) return r;
      budget -= r.bytes.length;
      const xml = decoder.decode(r.bytes);
      const t = ext === "xlsx" ? xmlText(xml.replace(/<\/si>/g, "</p>"), "") : xmlText(xml, ns);
      if (t) {
        parts.push(t);
        chars += t.length;
        if (chars >= ENOUGH_CHARS) break;
      }
    }
    const text = parts.join("\n\n").trim();
    return text ? { ok: true, text } : { ok: false, reason: paths.length ? "no_text" : "unreadable" };
  } catch {
    return { ok: false, reason: "unreadable" };
  }
}

async function pdfText(bytes: Uint8Array): Promise<ExtractResult> {
  let pdf: { numPages: number; getPage(i: number): Promise<{ getTextContent(): Promise<{ items: unknown[] }> }> } | null = null;
  try {
    const { getDocumentProxy } = await import("unpdf");
    // pdf.js가 넘긴 버퍼를 떼어 갈 수 있어 사본을 넘긴다
    pdf = await getDocumentProxy(new Uint8Array(bytes));
    const pages = Math.min(pdf.numPages, DOC_EXTRACT_MAX_PAGES);
    const parts: string[] = [];
    let total = 0;
    for (let i = 1; i <= pages && total < ENOUGH_CHARS; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      const t = tc.items
        .map((it) => {
          const o = it as { str?: unknown; hasEOL?: unknown };
          return typeof o.str === "string" ? `${o.str}${o.hasEOL ? "\n" : ""}` : "";
        })
        .join("")
        .replace(/[ \t]+/g, " ")
        .trim();
      if (t) {
        parts.push(t);
        total += t.length;
      }
    }
    const text = parts.join("\n\n").trim();
    return text ? { ok: true, text } : { ok: false, reason: "no_text" };
  } catch (e) {
    // 암호 걸린 pdf는 pdf.js가 PasswordException을 던진다
    return { ok: false, reason: (e as { name?: unknown } | null)?.name === "PasswordException" ? "encrypted" : "unreadable" };
  } finally {
    // pdf.js 6은 정리 함수가 문서가 아니라 불러오기 작업(loadingTask)에 있다
    const task = (pdf as unknown as { loadingTask?: { destroy?: () => Promise<void> } } | null)?.loadingTask;
    await task?.destroy?.().catch(() => {});
  }
}

/** 작업이 ms 안에 안 끝나면 timeout(작업 자체는 버림). 작업이 예외를 던져도 unreadable로. */
export async function withTimeout(job: Promise<ExtractResult>, ms: number): Promise<ExtractResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<ExtractResult>((r) => {
    timer = setTimeout(() => r({ ok: false, reason: "timeout" }), ms);
  });
  try {
    return await Promise.race([job, timeout]);
  } catch {
    return { ok: false, reason: "unreadable" };
  } finally {
    clearTimeout(timer);
  }
}

/** 형식별 글자 뽑기(15초 제한). txt·md는 여기 오지 않음(core.docText가 바로 읽음). */
export async function extractDocText(ext: string, bytes: Uint8Array, timeoutMs = DOC_EXTRACT_TIMEOUT_MS): Promise<ExtractResult> {
  const job =
    ext === "pdf" ? pdfText(bytes) : ext === "docx" || ext === "pptx" || ext === "xlsx" ? officeText(ext, bytes) : Promise.resolve<ExtractResult>({ ok: false, reason: "unreadable" });
  return withTimeout(job, timeoutMs);
}
