import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 키트 전체 흰 글자 단색 바탕 대비 훑기(IT12master msg_3afc8f6550f8).
 * 세 키트 소스의 클래스 문자열에서 text-white(올렸을 때만이면 hover:text-white)와 같은 문자열의
 * bg-*·hover:bg-*·active:bg-*·focus:bg-* 단색을 Tailwind v4 theme.css 실제 색값으로 계산해 흰 글자 대비 4.5 미만이 없어야 한다.
 * 그라데이션(bg-gradient)·투명도 붙은 색(/NN)은 바탕 합성이 필요해 화면 측정 대상이라 여기서 제외.
 */
const theme = readFileSync("node_modules/tailwindcss/theme.css", "utf8");
const num = (v: string) => (v === "none" ? 0 : parseFloat(v));
const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lumHex = (hex: string) => {
  let h = hex.replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return 0.2126 * lin(parseInt(h.slice(0, 2), 16)) + 0.7152 * lin(parseInt(h.slice(2, 4), 16)) + 0.0722 * lin(parseInt(h.slice(4, 6), 16));
};
const lumTw = (name: string): number | null => {
  const key = `--color-${name}: oklch(`;
  const i = theme.indexOf(key);
  if (i < 0) return null;
  const [l = "0", c = "0", h = "0"] = theme.slice(i + key.length, theme.indexOf(")", i)).trim().split(" ").filter(Boolean);
  const L = l.endsWith("%") ? parseFloat(l) / 100 : num(l);
  const C = num(c), H = num(h);
  const a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180);
  const L1 = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M1 = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S1 = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const cl = (v: number) => Math.min(1, Math.max(0, v));
  return (
    0.2126 * cl(4.0767416621 * L1 - 3.3077115913 * M1 + 0.2309699292 * S1) +
    0.7152 * cl(-1.2684380046 * L1 + 2.6097574011 * M1 - 0.3413193965 * S1) +
    0.0722 * cl(-0.0041960863 * L1 - 0.7034186147 * M1 + 1.707614701 * S1)
  );
};
const whiteRatio = (color: string): number | null => {
  if (color.startsWith("[#") && color.endsWith("]")) return 1.05 / (lumHex(color.slice(1, -1)) + 0.05);
  if (color.includes("/")) return null;
  const L = lumTw(color);
  return L == null ? null : 1.05 / (L + 0.05);
};

const ROOTS = ["src/app/admin/automation", "src/components/kit-instagram", "src/kits"];
const files: string[] = [];
const walk = (d: string) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (statSync(p).isDirectory()) walk(p);
    else if ((p.endsWith(".tsx") || p.endsWith(".ts")) && !p.includes(".test.")) files.push(p);
  }
};
ROOTS.forEach(walk);

const STATE_PREFIX = ["", "hover:", "active:", "focus:", "group-hover:"];
const classStrings = (src: string) => {
  const out: string[] = [];
  for (const m of src.matchAll(/`([^`]*)`/g)) out.push((m[1] ?? "").replace(/\$\{[^}]*\}/g, " "));
  for (const m of src.matchAll(/"([^"\n]*)"|'([^'\n]*)'/g)) out.push(m[1] ?? m[2] ?? "");
  return out;
};
const findings = () => {
  const bad: string[] = [];
  for (const f of files) {
    for (const str of classStrings(readFileSync(f, "utf8"))) {
      const toks = str.split(" ").map((t) => t.trim()).filter(Boolean);
      const baseWhite = toks.includes("text-white");
      const anyWhite = baseWhite || toks.includes("hover:text-white");
      if (!anyWhite || toks.some((t) => t.startsWith("bg-gradient"))) continue;
      for (const t of toks) {
        const prefix = STATE_PREFIX.find((p) => p && t.startsWith(p)) ?? "";
        const rest = t.slice(prefix.length);
        if (!rest.startsWith("bg-")) continue;
        const color = rest.slice(3);
        if (!/^[a-z]+-\d{2,3}(\/\d+)?$/.test(color) && !/^\[#[0-9a-fA-F]{3,6}\]$/.test(color)) continue;
        if (prefix === "" && !baseWhite) continue;
        const r = whiteRatio(color);
        if (r != null && r < 4.5) bad.push(`${f} ${t} ${r.toFixed(2)}`);
      }
    }
  }
  return [...new Set(bad)];
};

describe("키트 흰 글자 단색 바탕: 평소·올렸을 때 대비 4.5 이상", () => {
  it("훑을 파일이 있다(세 키트)", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => f.includes("blog"))).toBe(true);
    expect(files.some((f) => f.includes("kit-instagram"))).toBe(true);
    expect(files.some((f) => f.includes("threads"))).toBe(true);
  });
  it("4.5 미만 0곳", () => {
    expect(findings()).toEqual([]);
  });
  it("계산식 점검: 이번에 고친 옛 색은 실제로 미달이었다", () => {
    for (const c of ["green-600", "blue-500", "amber-500", "emerald-600", "orange-500", "purple-500", "red-500", "pink-500"]) {
      expect(whiteRatio(c)!, c).toBeLessThan(4.5);
    }
    for (const c of ["green-700", "blue-700", "amber-700", "emerald-700", "emerald-800", "orange-700", "purple-700", "red-700", "pink-700", "red-600", "pink-600"]) {
      expect(whiteRatio(c)!, c).toBeGreaterThanOrEqual(4.5);
    }
  });
});
