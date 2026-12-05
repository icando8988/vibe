import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 인스타 공용 단추 단색 변형 3종 흰 글자 대비 4.5 이상(IT12master msg_e2c75a4abe8b).
 * 운영은 관리자 Meta 앱 키가 없으면 연결 단추가 숨어 화면 측정이 안 되므로, Tailwind v4 theme.css 색값으로 정적 계산.
 */
const button = readFileSync("src/components/kit-instagram/ui/Button.tsx", "utf8");
const theme = readFileSync("node_modules/tailwindcss/theme.css", "utf8");

const oklch = (name: string): [number, number, number] => {
  const start = theme.indexOf(`--color-${name}: oklch(`);
  const m = start < 0 ? null : [null, theme.slice(start + `--color-${name}: oklch(`.length, theme.indexOf(")", start))];
  if (!m?.[1]) throw new Error(`색 없음: ${name}`);
  const [l = "0", c = "0", h = "0"] = m[1].trim().split(/\s+/);
  return [l.endsWith("%") ? parseFloat(l) / 100 : parseFloat(l), parseFloat(c), parseFloat(h)];
};
const luminance = (name: string) => {
  const [L, C, h] = oklch(name);
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const r = clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const bl = clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
};
const whiteRatio = (name: string) => 1.05 / (luminance(name) + 0.05);
const variant = (key: string) => {
  const line = button.split("\n").find((l) => l.trim().startsWith(`${key}: "`)) ?? "";
  return line.slice(line.indexOf('"') + 1, line.lastIndexOf('"'));
};

describe("인스타 단색 단추 3종: 평소·올렸을 때 흰 글자 대비 4.5 이상", () => {
  const expected: Record<string, [string, string]> = {
    facebook: ["blue-600", "blue-700"],
    instagram: ["emerald-700", "emerald-800"],
    danger: ["rose-700", "rose-800"],
  };
  for (const [key, [base, hover]] of Object.entries(expected)) {
    it(`${key}: bg-${base} / hover:bg-${hover}, 흰 글자`, () => {
      const cls = variant(key);
      expect(cls).toContain(`bg-${base} text-white hover:bg-${hover}`);
      expect(whiteRatio(base)).toBeGreaterThanOrEqual(4.5);
      expect(whiteRatio(hover)).toBeGreaterThanOrEqual(4.5);
      expect(whiteRatio(hover)).toBeGreaterThan(whiteRatio(base));
    });
  }
  it("옛 밝은 색(평소 emerald-600·rose-600, 올렸을 때 -500)이 남지 않는다", () => {
    for (const old of ["hover:bg-blue-500", "bg-emerald-600", "hover:bg-emerald-500", "bg-rose-600", "hover:bg-rose-500"]) expect(button).not.toContain(old);
  });
  it("계산식 점검: 옛 색은 실제로 미달이었다", () => {
    expect(whiteRatio("blue-500")).toBeLessThan(4.5);
    expect(whiteRatio("emerald-600")).toBeLessThan(4.5);
    expect(whiteRatio("rose-500")).toBeLessThan(4.5);
  });
});
