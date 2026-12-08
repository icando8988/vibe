import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** 사이트 탭 아이콘(DESIGN-SITE-ICON, Claude-test 운영 점검 12-08): 머리줄 로고(파란 동그라미 + 흰 ↗)와 같은 모양. 글자·출처 없음. */
const app = (p: string) => readFileSync(join(process.cwd(), "src/app", p));

describe("사이트 아이콘", () => {
  it("icon.svg: 로고 파란색 동그라미와 흰 화살표, 글자 없음", () => {
    const svg = app("icon.svg").toString("utf8");
    expect(svg).toContain('viewBox="0 0 64 64"');
    expect(svg).toContain('<circle cx="32" cy="32" r="32" fill="#2563eb"/>');
    expect(svg).toContain('stroke="#fff"');
    expect(svg).not.toMatch(/<text|<title|<desc/);
  });

  it("apple-icon.png는 180×180 PNG", () => {
    const png = app("apple-icon.png");
    expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(180);
    expect(png.readUInt32BE(20)).toBe(180);
  });

  it("favicon.ico는 16·32·48 세 장(그림은 PNG)", () => {
    const ico = app("favicon.ico");
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(3);
    const sizes = [0, 1, 2].map((i) => ico.readUInt8(6 + 16 * i));
    expect(sizes).toEqual([16, 32, 48]);
    for (let i = 0; i < 3; i++) {
      const at = ico.readUInt32LE(6 + 16 * i + 12);
      expect(ico.subarray(at + 1, at + 4).toString("latin1")).toBe("PNG");
    }
  });
});
