/**
 * 홈 훈련 누적 거리(Google 시트) 공개 읽기 r2 — 합성 응답만(실제 시트를 부르지 않음).
 * 응답 모양은 gviz out:json(headers=0, range=A6:B6) 실제 모양과 같게 만든다.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isTrainingSheetDistance } from "@/lib/content/training-sheet-distance";
import {
  loadTrainingSheetDistance,
  newSheetCache,
  parseTrainingSheetGviz,
  TRAINING_SHEET_FRESH_MS,
  TRAINING_SHEET_URL,
  type SheetFetch,
} from "@/server/public-feed/training-sheet-source-core";

type Cell = { v: unknown; f?: string } | null;
const gviz = (label: Cell, value: Cell, valueType = "number", extra: Record<string, unknown> = {}) =>
  `/*O_o*/\ngoogle.visualization.Query.setResponse(${JSON.stringify({
    version: "0.6", reqId: "0", status: "ok", sig: "1",
    table: { cols: [{ id: "A", label: "", type: "string" }, { id: "B", label: "", type: valueType, pattern: "General" }], rows: [{ c: [label, value] }], parsedNumHeaders: 0 },
    ...extra,
  })});`;
const LABEL = { v: "누적 거리(km)" };
const ok = (km: number) => gviz(LABEL, { v: km, f: String(km) });
const reply = (text: string, status = 200): SheetFetch => async () => ({ status, text: async () => text });

describe("해석: A6 이름표 + B6 km 숫자만", () => {
  it("실제와 같은 모양 4942.27km → 4,942,270m, 공개 값은 totalMeters 하나", () => {
    const p = parseTrainingSheetGviz(gviz(LABEL, { v: 4942.2699999999995, f: "4942.27" }));
    expect(p).toEqual({ ok: true, value: { totalMeters: 4942270 } });
    expect(p.ok && isTrainingSheetDistance(p.value)).toBe(true);
    expect(isTrainingSheetDistance({ totalMeters: 1, label: "x" })).toBe(false);
    expect(isTrainingSheetDistance({ totalMeters: 0 })).toBe(true);
    expect(isTrainingSheetDistance({ totalMeters: -1 })).toBe(false);
    expect(isTrainingSheetDistance({ totalMeters: 1.5 })).toBe(false);
  });

  it("이름표 앞뒤 공백은 허용, 다른 이름표·단위(m)·없는 이름표는 label_mismatch", () => {
    expect(parseTrainingSheetGviz(gviz({ v: " 누적 거리(km) " }, { v: 10 })).ok).toBe(true);
    for (const l of [{ v: "누적 거리(m)" }, { v: "누적 거리" }, { v: "목표 거리(km)" }, null, { v: 5 }]) {
      expect(parseTrainingSheetGviz(gviz(l, { v: 10 })), JSON.stringify(l)).toEqual({ ok: false, reason: "label_mismatch" });
    }
  });

  it("0은 유효한 실적(0km → totalMeters 0), 빈 값·음수·숫자 아님·상한 초과는 나눈다", () => {
    expect(parseTrainingSheetGviz(gviz(LABEL, null))).toEqual({ ok: false, reason: "empty" });
    expect(parseTrainingSheetGviz(gviz(LABEL, { v: null }))).toEqual({ ok: false, reason: "empty" });
    expect(parseTrainingSheetGviz(gviz(LABEL, { v: 0, f: "0" }))).toEqual({ ok: true, value: { totalMeters: 0 } });
    expect(parseTrainingSheetGviz(gviz(LABEL, { v: 0.0001 }))).toEqual({ ok: true, value: { totalMeters: 0 } });
    expect(parseTrainingSheetGviz(gviz(LABEL, { v: "" }, "string"))).toEqual({ ok: false, reason: "empty" });
    expect(parseTrainingSheetGviz(gviz(LABEL, { v: -3 }))).toEqual({ ok: false, reason: "negative" });
    expect(parseTrainingSheetGviz(gviz(LABEL, { v: "4942.27" }, "string"))).toEqual({ ok: false, reason: "not_number" });
    expect(parseTrainingSheetGviz(gviz(LABEL, { v: "#REF!" }, "string"))).toEqual({ ok: false, reason: "not_number" });
    expect(parseTrainingSheetGviz(gviz(LABEL, { v: 12 }, "string"))).toEqual({ ok: false, reason: "not_number" });
    expect(parseTrainingSheetGviz(gviz(LABEL, { v: 100_000.5 }))).toEqual({ ok: false, reason: "too_large" });
    expect(parseTrainingSheetGviz(gviz(LABEL, { v: 100_000 }))).toEqual({ ok: true, value: { totalMeters: 100_000_000 } });
  });

  it("응답 모양이 틀리면 bad_response(감싼 글 없음·JSON 깨짐·status error·칸 수·줄 수)", () => {
    const base = JSON.parse(ok(1).slice(ok(1).indexOf("(") + 1, ok(1).lastIndexOf(");")));
    const wrap = (o: unknown) => `google.visualization.Query.setResponse(${JSON.stringify(o)});`;
    for (const t of [
      "<html>로그인</html>",
      "google.visualization.Query.setResponse({깨짐);",
      wrap({ ...base, status: "error", errors: [{ reason: "access_denied" }] }),
      wrap({ ...base, table: { ...base.table, cols: [base.table.cols[0]] } }),
      wrap({ ...base, table: { ...base.table, rows: [base.table.rows[0], base.table.rows[0]] } }),
    ]) expect(parseTrainingSheetGviz(t), t.slice(0, 40)).toEqual({ ok: false, reason: "bad_response" });
    expect(parseTrainingSheetGviz(wrap({ ...base, table: { ...base.table, rows: [] } }))).toEqual({ ok: false, reason: "empty" });
  });
});

describe("조회 범위와 진입점", () => {
  it("요청 주소는 공개 시트의 A6:B6만, 인증 정보 없음", () => {
    const u = new URL(TRAINING_SHEET_URL);
    expect(u.origin + u.pathname).toBe("https://docs.google.com/spreadsheets/d/1PUV0ujhhp9gAkgS6DcEo_wznF2PHYe0boATIaHc_rpA/gviz/tq");
    expect(Object.fromEntries(u.searchParams)).toEqual({ tqx: "out:json", headers: "0", gid: "100341977", range: "A6:B6" });
  });

  it("진입점은 server-only, 쿠키·세션·환경 변수·로그를 쓰지 않고, 공개 값만 돌려준다", () => {
    const src = readFileSync("src/server/public-feed/training-sheet-source.ts", "utf8");
    const core = readFileSync("src/server/public-feed/training-sheet-source-core.ts", "utf8");
    expect(src).toContain('import "server-only"');
    expect(src).toContain(".value;");
    for (const s of [src, core]) expect(s).not.toMatch(/process\.env|cookies\(|console\.|supabase|strava/i);
  });
});

describe("조회·캐시·실패 구분", () => {
  it("성공 → 5분 안에는 다시 부르지 않음 → 5분 뒤 다시 부름", async () => {
    let calls = 0;
    const f: SheetFetch = async (url) => {
      calls++;
      expect(url).toBe(TRAINING_SHEET_URL);
      return { status: 200, text: async () => ok(4942.27) };
    };
    const cache = newSheetCache();
    let t = 1_000_000;
    expect(await loadTrainingSheetDistance(f, cache, () => t)).toEqual({ value: { totalMeters: 4942270 }, reason: "fresh" });
    t += TRAINING_SHEET_FRESH_MS - 1;
    expect(await loadTrainingSheetDistance(f, cache, () => t)).toEqual({ value: { totalMeters: 4942270 }, reason: "cached" });
    expect(calls).toBe(1);
    t += 2;
    expect((await loadTrainingSheetDistance(f, cache, () => t)).reason).toBe("fresh");
    expect(calls).toBe(2);
  });

  it("만료 시 동시 요청은 같은 조회를 사용하고 성공 값은 다음 요청에도 남는다", async () => {
    const cache = newSheetCache();
    let t = 0;
    await loadTrainingSheetDistance(reply(ok(10)), cache, () => t);
    t = TRAINING_SHEET_FRESH_MS;
    const pending = Promise.withResolvers<Awaited<ReturnType<SheetFetch>>>();
    let fetches = 0;
    const first = loadTrainingSheetDistance(() => { fetches++; return pending.promise; }, cache, () => t);
    const other = loadTrainingSheetDistance(async () => {
      fetches++;
      return { status: 500, text: async () => "" };
    }, cache, () => t);
    pending.resolve({ status: 200, text: async () => ok(0) });
    expect(await Promise.all([first, other])).toEqual([
      { value: { totalMeters: 0 }, reason: "fresh" },
      { value: { totalMeters: 0 }, reason: "fresh" },
    ]);
    expect(await loadTrainingSheetDistance(reply("", 500), cache, () => t)).toEqual({ value: { totalMeters: 0 }, reason: "cached" });
    expect(fetches).toBe(1);
  });

  it("공유 조회가 실패해도 이어진 요청은 새로 조회할 수 있다", async () => {
    const cache = newSheetCache();
    const pending = Promise.withResolvers<Awaited<ReturnType<SheetFetch>>>();
    const first = loadTrainingSheetDistance(() => pending.promise, cache);
    const other = loadTrainingSheetDistance(reply(ok(1)), cache);
    pending.resolve({ status: 500, text: async () => "" });
    expect(await Promise.all([first, other])).toEqual([
      { value: null, reason: "http_error" },
      { value: null, reason: "http_error" },
    ]);
    expect(await loadTrainingSheetDistance(reply(ok(1)), cache)).toEqual({ value: { totalMeters: 1000 }, reason: "fresh" });
  });

  it("0km도 성공 값으로 5분 캐시된다", async () => {
    let calls = 0;
    const f: SheetFetch = async () => { calls++; return { status: 200, text: async () => ok(0) }; };
    const cache = newSheetCache();
    let t = 0;
    expect(await loadTrainingSheetDistance(f, cache, () => t)).toEqual({ value: { totalMeters: 0 }, reason: "fresh" });
    t = TRAINING_SHEET_FRESH_MS - 1;
    expect(await loadTrainingSheetDistance(f, cache, () => t)).toEqual({ value: { totalMeters: 0 }, reason: "cached" });
    expect(calls).toBe(1);
  });

  it("유효 캐시 안에서는 시트가 망가져도 부르지 않아 값 유지, 5분 지나 새 조회가 실패하면 옛 값 없이 null", async () => {
    const cache = newSheetCache();
    let t = 0;
    await loadTrainingSheetDistance(reply(ok(10)), cache, () => t);
    t = TRAINING_SHEET_FRESH_MS - 1;
    expect(await loadTrainingSheetDistance(reply("", 500), cache, () => t)).toEqual({ value: { totalMeters: 10000 }, reason: "cached" });
    for (const [bad, reason] of [[reply("", 500), "http_error"], [async () => { throw new Error("망 끊김"); }, "http_error"], [reply("<html></html>"), "bad_response"]] as [SheetFetch, string][]) {
      const c = newSheetCache();
      let u = 0;
      await loadTrainingSheetDistance(reply(ok(10)), c, () => u);
      u = TRAINING_SHEET_FRESH_MS;
      expect(await loadTrainingSheetDistance(bad, c, () => u)).toEqual({ value: null, reason });
      expect(c).toEqual({ value: null, at: null, pending: null });
    }
    expect(await loadTrainingSheetDistance(reply("", 302), newSheetCache())).toEqual({ value: null, reason: "http_error" });
  });

  it("시트 상태(빈 값·음수·숫자 아님·이름표 다름)는 null이고 마지막 성공 값을 버린다", async () => {
    for (const [text, reason] of [[gviz(LABEL, null), "empty"], [ok(-1), "negative"], [gviz(LABEL, { v: "abc" }, "string"), "not_number"], [gviz({ v: "누적 거리(m)" }, { v: 5 }), "label_mismatch"]] as const) {
      const cache = newSheetCache();
      let t = 0;
      await loadTrainingSheetDistance(reply(ok(10)), cache, () => t);
      t = TRAINING_SHEET_FRESH_MS + 1;
      expect(await loadTrainingSheetDistance(reply(text), cache, () => t)).toEqual({ value: null, reason });
      expect(await loadTrainingSheetDistance(reply("", 500), cache, () => t)).toEqual({ value: null, reason: "http_error" });
    }
  });

  it("시간 초과는 만료 뒤라면 옛 값 없이 null", async () => {
    const cache = newSheetCache();
    let t = 0;
    await loadTrainingSheetDistance(reply(ok(10)), cache, () => t);
    t = TRAINING_SHEET_FRESH_MS + 1;
    expect(await loadTrainingSheetDistance(() => new Promise(() => undefined), cache, () => t, 30)).toEqual({ value: null, reason: "timeout" });
  });

  it("시간 초과: 중단 신호를 무시하는 조회도 정한 시간에 끊고 timeout, 신호는 중단됨", async () => {
    let signal: AbortSignal | null = null;
    const hang: SheetFetch = (_u, s) => {
      signal = s;
      return new Promise(() => undefined);
    };
    const started = Date.now();
    expect(await loadTrainingSheetDistance(hang, newSheetCache(), Date.now, 50)).toEqual({ value: null, reason: "timeout" });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(signal!.aborted).toBe(true);
  });
});
