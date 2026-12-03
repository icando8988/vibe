import { describe, expect, it, vi } from "vitest";
import { formatPhone, normalizePhone, parseFullName, readMyContact, saveMyContact } from "@/server/member-profile/core";

const form = (o: Record<string, unknown>) => ({ get: (k: string) => (k in o ? o[k] : null) });

describe("입력 검사", () => {
  it.each([
    ["010-1234-5678", "01012345678"],
    [" 010 1234 5678 ", "01012345678"],
    ["(011)123.4567", "0111234567"],
    ["+82 10-1234-5678", "01012345678"],
    ["+82 010 1234 5678", "01012345678"],
    ["", null],
    ["   ", null],
  ])("휴대폰 %s → %s", (v, out) => expect(normalizePhone(v)).toEqual({ ok: true, value: out }));

  it.each(["02-123-4567", "010-12-34", "0101234567890", "010-abcd-5678", "1".repeat(41)])("휴대폰 %s는 거절", (v) => expect(normalizePhone(v).ok).toBe(false));

  it("이름은 40자, 제어 문자 없음, 빈 값은 null", () => {
    expect(parseFullName("  홍길동 ")).toEqual({ ok: true, value: "홍길동" });
    expect(parseFullName("")).toEqual({ ok: true, value: null });
    expect(parseFullName("가".repeat(40)).ok).toBe(true);
    expect(parseFullName("가".repeat(41)).ok).toBe(false);
    expect(parseFullName("a\nb").ok).toBe(false);
    for (const c of ["\u0080", "\u0085", "\u009f"]) expect(parseFullName(`a${c}b`).ok).toBe(false); // C1 제어 문자도 DB처럼 거절
  });

  it("이름의 보이지 않는 글자는 어디에 있든 지우고, 남는 것이 없으면 지우기(null)", () => {
    expect(parseFullName("\u200B")).toEqual({ ok: true, value: null });
    expect(parseFullName(" \u200B\u200C\u200D\uFEFF\u2060 ")).toEqual({ ok: true, value: null });
    expect(parseFullName("\u3000\u00A0\u200B\u3000")).toEqual({ ok: true, value: null });
    expect(parseFullName("\u00A0홍\u200B길\u00AD동\uFEFF ")).toEqual({ ok: true, value: "홍길동" });
    expect(parseFullName("\u202E홍길동\u202C")).toEqual({ ok: true, value: "홍길동" });
    expect(parseFullName("홍 길동")).toEqual({ ok: true, value: "홍 길동" });
    expect(parseFullName(`${"가".repeat(40)}\u200B\u200B`)).toEqual({ ok: true, value: "가".repeat(40) });
  });

  it("한글 채움 문자만이면 지우기, ZWJ는 글자 사이면 남기고 앞뒤만 걷기(대체판)", () => {
    for (const f of ["\u3164", "\u115F", "\u1160", "\uFFA0"]) expect(parseFullName(` ${f}${f} `)).toEqual({ ok: true, value: null });
    expect(parseFullName("홍\u3164길동")).toEqual({ ok: true, value: "홍길동" });
    expect(parseFullName("\uD83D\uDC68\u200D\uD83D\uDC69")).toEqual({ ok: true, value: "\uD83D\uDC68\u200D\uD83D\uDC69" });
    expect(parseFullName("\u200D홍길동\u200D")).toEqual({ ok: true, value: "홍길동" });
    expect(parseFullName(" \u200D\u200B\u200D ")).toEqual({ ok: true, value: null });
  });

  it("표시 모양", () => {
    expect(formatPhone("01012345678")).toBe("010-1234-5678");
    expect(formatPhone("0111234567")).toBe("011-123-4567");
  });
});

describe("읽기와 저장", () => {
  it("저장은 정규화한 값만 본인 함수로 보낸다", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    expect(await saveMyContact({ getClient: async () => ({ rpc }) }, form({ name: " 홍길동 ", phone: "010-1234-5678", userId: "남의 id" }))).toBe("saved");
    expect(rpc).toHaveBeenCalledWith("member_save_my_contact", { p_full_name: "홍길동", p_phone: "01012345678" });
  });

  it("비우고 저장하면 null을 보내 지운다", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    await saveMyContact({ getClient: async () => ({ rpc }) }, form({ name: "", phone: "" }));
    expect(rpc).toHaveBeenCalledWith("member_save_my_contact", { p_full_name: null, p_phone: null });
  });

  it("틀린 입력은 DB를 부르지 않고, DB 오류·연결 없음·예외는 save_failed", async () => {
    const rpc = vi.fn();
    const d = { getClient: async () => ({ rpc }) };
    expect(await saveMyContact(d, form({ name: "가".repeat(41) }))).toBe("invalid_name");
    expect(await saveMyContact(d, form({ phone: "02-123-4567" }))).toBe("invalid_phone");
    expect(rpc).not.toHaveBeenCalled();
    expect(await saveMyContact({ getClient: async () => ({ rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "22023" } }) }) }, form({}))).toBe("save_failed");
    expect(await saveMyContact({ getClient: async () => null }, form({}))).toBe("save_failed");
    expect(await saveMyContact({ getClient: async () => ({ rpc: vi.fn().mockRejectedValue(new Error("x")) }) }, form({}))).toBe("save_failed");
  });

  it("읽기: 한 행, 없음, 오류", async () => {
    const d = (r: unknown) => ({ getClient: async () => ({ rpc: vi.fn().mockResolvedValue(r) }) });
    expect(await readMyContact(d({ data: [{ full_name: "홍길동", phone: "01012345678" }], error: null }))).toEqual({ status: "ok", fullName: "홍길동", phone: "01012345678" });
    expect(await readMyContact(d({ data: [], error: null }))).toEqual({ status: "ok", fullName: null, phone: null });
    expect(await readMyContact(d({ data: null, error: { code: "42501" } }))).toEqual({ status: "error" });
    expect(await readMyContact({ getClient: async () => null })).toEqual({ status: "error" });
  });
});
