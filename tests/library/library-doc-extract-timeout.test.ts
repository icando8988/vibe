/**
 * 글자 뽑기 15초 초과 뒤 정리(BE-LIBRARY-PDF-TIMEOUT-CLEANUP, Claude-master msg_0382cf1c3634, Claude-test 제안 5번).
 * 예전: loadingTask.destroy()가 pdfText의 finally에만 있어, timeout을 돌려준 뒤에도 pdf.js 작업이 계속 돌았다.
 * 지금: timeout 때 취소 신호를 끊어 불러온 문서는 그 자리에서, 불러오는 중이면 불러오기가 끝나는 즉시 정리한다.
 * unpdf는 가짜로 바꾼다(실제 pdf.js 없음, 네트워크 없음).
 */
import type JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type FakePage = { getTextContent(): Promise<{ items: unknown[] }> };
type FakeDoc = { numPages: number; getPage(i: number): Promise<FakePage>; loadingTask: { destroy: () => Promise<void> } };

const state: { load: () => Promise<FakeDoc> } = { load: () => Promise.reject(new Error("설정 안 됨")) };
vi.mock("unpdf", () => ({ getDocumentProxy: () => state.load() }));

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** getPage가 destroy 전까지 끝나지 않는 문서(쪽 읽기에서 오래 걸리는 pdf 흉내). destroy하면 기다리던 쪽이 거절된다. */
function hangingDoc() {
  const waiting: ((e: Error) => void)[] = [];
  const getPage = vi.fn(() => new Promise<FakePage>((_, rej) => waiting.push(rej)));
  const destroy = vi.fn(async () => {
    for (const rej of waiting.splice(0)) rej(new Error("Worker was destroyed"));
  });
  const doc: FakeDoc = { numPages: 3, getPage, loadingTask: { destroy } };
  return { doc, getPage, destroy };
}

afterEach(() => {
  state.load = () => Promise.reject(new Error("설정 안 됨"));
});

describe("pdf 시간 초과 뒤 정리", () => {
  it("불러온 뒤 쪽 읽기에서 시간 초과 → timeout을 돌려주자마자 loadingTask.destroy() 한 번", async () => {
    const { extractDocText } = await import("@/server/library/doc-extract");
    const h = hangingDoc();
    state.load = async () => h.doc;
    const r = await extractDocText("pdf", new Uint8Array([1]), 30);
    expect(r).toEqual({ ok: false, reason: "timeout" });
    await tick(0);
    expect(h.destroy).toHaveBeenCalledTimes(1);
    // 정리 뒤 거절된 getPage가 finally로 흘러가도 두 번 정리하지 않음, 다음 쪽으로 넘어가지 않음
    await tick(30);
    expect(h.destroy).toHaveBeenCalledTimes(1);
    expect(h.getPage).toHaveBeenCalledTimes(1);
  });

  it("불러오는 중에 시간 초과 → 그때는 손잡이가 없어 기다렸다가, 불러오기가 끝나는 즉시 destroy, 쪽은 읽지 않음", async () => {
    const { extractDocText } = await import("@/server/library/doc-extract");
    const h = hangingDoc();
    state.load = () => tick(80).then(() => h.doc);
    const r = await extractDocText("pdf", new Uint8Array([1]), 20);
    expect(r).toEqual({ ok: false, reason: "timeout" });
    expect(h.destroy).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(h.destroy).toHaveBeenCalledTimes(1), { timeout: 500, interval: 5 });
    expect(h.getPage).not.toHaveBeenCalled();
  });

  it("제때 끝나면 결과 그대로, destroy는 finally에서 한 번(시간 초과 정리와 겹치지 않음)", async () => {
    const { extractDocText } = await import("@/server/library/doc-extract");
    const destroy = vi.fn(async () => {});
    state.load = async () => ({
      numPages: 1,
      getPage: async () => ({ getTextContent: async () => ({ items: [{ str: "빠른 문서", hasEOL: false }] }) }),
      loadingTask: { destroy },
    });
    expect(await extractDocText("pdf", new Uint8Array([1]), 1000)).toEqual({ ok: true, text: "빠른 문서" });
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("destroy가 실패해도 결과는 timeout(밖으로 던지지 않음)", async () => {
    const { extractDocText } = await import("@/server/library/doc-extract");
    const h = hangingDoc();
    h.doc.loadingTask.destroy = vi.fn(async () => {
      throw new Error("정리 실패");
    });
    state.load = async () => h.doc;
    expect(await extractDocText("pdf", new Uint8Array([1]), 20)).toEqual({ ok: false, reason: "timeout" });
    await tick(0);
    expect(h.doc.loadingTask.destroy).toHaveBeenCalledTimes(1);
  });
});

describe("withTimeout 정리 부르기", () => {
  it("시간 초과 때만 onTimeout을 한 번 부르고, 제때 끝나면 부르지 않음", async () => {
    const { withTimeout } = await import("@/server/library/doc-extract");
    const late = vi.fn();
    expect(await withTimeout(new Promise(() => {}), 5, late)).toEqual({ ok: false, reason: "timeout" });
    expect(late).toHaveBeenCalledTimes(1);
    const fast = vi.fn();
    expect(await withTimeout(Promise.resolve({ ok: true, text: "빠름" }), 1000, fast)).toEqual({ ok: true, text: "빠름" });
    await tick(0);
    expect(fast).not.toHaveBeenCalled();
  });

  it("onTimeout이 던져도 결과는 timeout", async () => {
    const { withTimeout } = await import("@/server/library/doc-extract");
    const r = await withTimeout(new Promise(() => {}), 5, () => {
      throw new Error("정리 실패");
    });
    expect(r).toEqual({ ok: false, reason: "timeout" });
  });
});

describe("office(zip) 시간 초과 뒤 멈춤", () => {
  /** data만 조금 주고 end를 안 내는 스트림(풀기가 오래 걸리는 zip 흉내) */
  function slowEntry() {
    const handlers: Record<string, ((x?: unknown) => void)[]> = {};
    const stream = {
      on(ev: string, cb: (x?: unknown) => void) {
        (handlers[ev] ??= []).push(cb);
        return stream;
      },
      resume: vi.fn(() => {
        for (const cb of handlers.data ?? []) cb(new Uint8Array(10));
        return stream;
      }),
      pause: vi.fn(() => stream),
    };
    const entry = { internalStream: () => stream } as unknown as JSZip.JSZipObject;
    return { entry, stream };
  }

  it("readCounted: 신호가 끊기면 풀기를 멈추고(pause) timeout", async () => {
    const { readCounted } = await import("@/server/library/doc-extract");
    const { entry, stream } = slowEntry();
    const ctl = new AbortController();
    const p = readCounted(entry, 1024, ctl.signal);
    await tick(5);
    ctl.abort();
    expect(await p).toEqual({ ok: false, reason: "timeout" });
    expect(stream.pause).toHaveBeenCalledTimes(1);
  });

  it("readCounted: 이미 끊긴 신호면 풀기를 시작하지 않음", async () => {
    const { readCounted } = await import("@/server/library/doc-extract");
    const { entry, stream } = slowEntry();
    const ctl = new AbortController();
    ctl.abort();
    expect(await readCounted(entry, 1024, ctl.signal)).toEqual({ ok: false, reason: "timeout" });
    expect(stream.resume).not.toHaveBeenCalled();
  });

  it("readCounted: 신호 없이 부르면 예전 그대로(끝나면 바이트)", async () => {
    const { readCounted } = await import("@/server/library/doc-extract");
    const handlers: Record<string, ((x?: unknown) => void)[]> = {};
    const stream = {
      on(ev: string, cb: (x?: unknown) => void) {
        (handlers[ev] ??= []).push(cb);
        return stream;
      },
      resume() {
        for (const cb of handlers.data ?? []) cb(new Uint8Array([65, 66]));
        for (const cb of handlers.end ?? []) cb();
        return stream;
      },
      pause: () => stream,
    };
    const entry = { internalStream: () => stream } as unknown as JSZip.JSZipObject;
    expect(await readCounted(entry, 1024)).toEqual({ ok: true, bytes: new Uint8Array([65, 66]) });
  });
});
