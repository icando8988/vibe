import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PHOTO_FILES } from "@/components/photo-credit";

/**
 * 사진 교체(2026-12-06, 주인님 "출처 전부 빼" + IT12master msg_49cbde659224): 출처 표기가 필요한 CC BY-SA 사진 둘을 CC0 사진으로.
 * - 큰 사진(홈·로그인·개발 문서 띠): Wikimedia Commons "Sandy trail on a Gravel Bike.jpg"(CC0 1.0) 위쪽 정사각, 1080×1080
 * - 사진 띠(키트·콘텐츠 배포·준비 중·홈 띠): Wikimedia Commons "Mongolina steppe.jpg"(CC0 1.0) 지평선 부분, 1920×275
 * - 텐트 사진(prep)은 원래 CC0라 그대로. 촬영 정보(EXIF)는 지우고 넣음.
 */
const root = process.cwd();
const pub = (p: string) => join(root, "public", p);

describe("CC0 사진 교체", () => {
  it("파일 목록이 새 사진을 가리키고 크기는 그대로", () => {
    expect(PHOTO_FILES.hero).toEqual({ webp: "/images/home/home-hero-gravel-trail.webp", jpg: "/images/home/home-hero-gravel-trail.jpg", width: 1080, height: 1080 });
    expect(PHOTO_FILES.band).toEqual({ webp: "/images/home/home-band-steppe.webp", jpg: "/images/home/home-band-steppe.jpg", width: 1920, height: 275 });
    expect(PHOTO_FILES.prep.jpg).toBe("/images/home/home-prep-tent.jpg");
  });
  it("새 파일은 있고, CC BY-SA 옛 파일은 없음", () => {
    for (const f of Object.values(PHOTO_FILES)) {
      expect(existsSync(pub(f.jpg)), f.jpg).toBe(true);
      expect(existsSync(pub(f.webp)), f.webp).toBe(true);
    }
    for (const old of ["home-hero-gravel-road", "home-band-kazakhstan"]) {
      expect(existsSync(pub(`images/home/${old}.jpg`))).toBe(false);
      expect(existsSync(pub(`images/home/${old}.webp`))).toBe(false);
    }
  });
  it("jpg 실제 크기가 목록과 같다(SOF 머리 읽기)", () => {
    const size = (p: string) => {
      const b = readFileSync(pub(p));
      for (let i = 2; i < b.length - 9; ) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1] ?? 0;
        if (m >= 0xc0 && m <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
        i += 2 + b.readUInt16BE(i + 2);
      }
      return [0, 0];
    };
    expect(size(PHOTO_FILES.hero.jpg)).toEqual([1080, 1080]);
    expect(size(PHOTO_FILES.band.jpg)).toEqual([1920, 275]);
  });
  it("홈 화면 글자 그대로 경로만 새 사진", () => {
    const h = readFileSync(join(root, "src/components/project-home.tsx"), "utf8");
    expect(h).not.toContain("home-hero-gravel-trail"); // FRONT-HOME-HERO-B(12-10): 홈 히어로 바탕 사진은 빠짐(사진 파일·PHOTO_FILES.hero는 다른 화면용으로 그대로)
    expect(h).toContain('<img src="/images/home/home-band-steppe.jpg" alt="" width={1920} height={275}');
    expect(h).not.toMatch(/gravel-road|kazakhstan/);
  });
});
