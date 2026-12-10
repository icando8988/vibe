import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PHOTO_FILES } from "@/components/photo-credit";

/**
 * 관리자 사진 띠 교체(AGY-design 시안 DESIGN-ADMIN-BAND-PHOTO-REFRESH-20261210, Codex-master 배정 12-10):
 * 주인님 직접 촬영 사진 4장, 홈 히어로 B안 톤(웜 골드 #e2c68c·금선), 사진 위 글 없음(DEC-IMAGE-NO-CAPTION-20261206).
 */
const root = process.cwd();
const src = (p: string) => readFileSync(join(root, p), "utf8");
const ADMIN = ["adminRoadWide", "adminRoadClose", "adminSea", "adminHand", "adminTraining"] as const;

describe("관리자 띠 사진 파일", () => {
  it("다섯 장 모두 webp·jpg 둘 다 있고, 크기 표기가 실제 jpg와 같다", () => {
    for (const k of ADMIN) {
      const f = PHOTO_FILES[k];
      expect(f.webp).toMatch(/^\/images\/admin\/admin-band-[a-z-]+\.webp$/);
      expect(f.jpg).toBe(f.webp.replace(/\.webp$/, ".jpg"));
      const jpg = readFileSync(join(root, "public", f.jpg));
      // SOF0/SOF2 표식에서 높이·폭 읽기
      let i = 2, w = 0, h = 0;
      while (i < jpg.length) {
        if (jpg[i] !== 0xff) { i++; continue; }
        const m = jpg[i + 1];
        if (m === 0xc0 || m === 0xc2) { h = jpg.readUInt16BE(i + 5); w = jpg.readUInt16BE(i + 7); break; }
        i += 2 + jpg.readUInt16BE(i + 2);
      }
      expect([w, h]).toEqual([f.width, f.height]);
      expect(statSync(join(root, "public", f.webp)).size).toBeGreaterThan(10_000);
    }
  });
  it("사진 속 기록(Exif, 위치 정보 포함)이 없다", () => {
    for (const k of ADMIN) {
      const jpg = readFileSync(join(root, "public", PHOTO_FILES[k].jpg));
      expect(jpg.includes(Buffer.from("Exif\0\0"))).toBe(false);
      const webp = readFileSync(join(root, "public", PHOTO_FILES[k].webp));
      expect(webp.includes(Buffer.from("EXIF"))).toBe(false);
    }
  });
  it("홈·로그인이 쓰는 옛 키(hero·band·prep)는 그대로 둔다", () => {
    expect(Object.keys(PHOTO_FILES)).toEqual(expect.arrayContaining(["hero", "band", "prep"]));
  });
});

describe("화면별 띠 사진(시안 2절 매핑)", () => {
  it("배포·자동화 준비=원경 산길, 발행=근경 산길, 참여·자료실·개발 문서=바닷가, 내 정보=상생의 손(AGY 시각 검수 12-10: 발행 60% 28%, 배포 65% 40%)", () => {
    expect(src("src/app/admin/distribution/page.tsx")).toContain('photo: "adminRoadWide", position: "65% 40%"');
    expect(src("src/app/admin/automation/preparing.tsx")).toContain('photo: "adminRoadWide", position: "65% 48%"');
    expect(src("src/app/admin/publish/_view/shell.tsx")).toContain('photo: "adminRoadClose",\n  position: "60% 28%",');
    expect(src("src/app/admin/participation/_view/shell.tsx")).toContain('photo: "adminSea",\n  position: "62% 38%",');
    expect(src("src/components/library/gate.tsx")).toContain('photo: "adminSea" as const, position: "62% 38%"');
    expect(src("src/app/admin/dev-docs/page.tsx")).toContain('photo: "adminSea", position: "62% 38%"');
    expect(src("src/app/admin/profile/page.tsx")).toContain('photo: "adminHand", position: "68% 44%"');
  });
  it("관리자 화면에 옛 CC0 띠 사진 지정이 남지 않는다", () => {
    for (const f of ["src/app/admin/distribution/page.tsx", "src/app/admin/automation/preparing.tsx", "src/app/admin/publish/_view/shell.tsx", "src/app/admin/participation/_view/shell.tsx", "src/components/library/gate.tsx", "src/app/admin/dev-docs/page.tsx", "src/app/admin/profile/page.tsx"]) {
      expect(src(f)).not.toMatch(/photo: "(hero|band|prep)"/);
    }
  });
});

describe("훈련 기록 띠(AGY 시안 DESIGN-ADMIN-TRAINING-BAND-20261210, 12-10 배정)", () => {
  const page = src("src/app/admin/training/page.tsx");
  it("노란선 주행 사진 55% 40%, 머리말 '훈련 기록', 안내 한 줄", () => {
    expect(page).toContain('kicker: "훈련 기록",\n  photo: "adminTraining",\n  position: "55% 40%",\n  lead: "출항 전 천 일 훈련 기록과 Strava 연동을 관리합니다.",');
  });
  it("두 PageMain(안내 상태, 본 화면) 모두 띠를 넘기고 제목은 그대로", () => {
    expect(page.split('<PageMain title="훈련 기록 관리" keepAll band={TRAINING_BAND}>').length - 1).toBe(2);
    expect(page).not.toMatch(/<PageMain title="훈련 기록 관리" keepAll>/);
  });
});

describe("띠 CSS(시안 3절)", () => {
  const css = src("src/styles/design.css");
  const band = css.slice(css.indexOf(".ds-admin-band { --admin-gold"), css.indexOf("/* HOME-05 도전자 소개"));
  it("띠 안에서만 웜 골드·금선, 머리줄 금색은 그대로", () => {
    expect(band).toContain(".ds-admin-band { --admin-gold: #e2c68c; --admin-line: rgba(226, 198, 140, .32);");
    expect(band).toContain("border-bottom: 1px solid var(--admin-line);");
    expect(band).toMatch(/\.ds-admin-band::after \{ content: ""; position: absolute; inset: 0 0 auto 0; height: 1px;/);
    expect(band).toContain("color: var(--admin-gold); }");
    expect(band).not.toContain("#ffcf5a");
    expect(css).toContain(".ds-header--admin { --admin-navy: #07111f; --admin-ink: #f4f7fb; --admin-sub: #d3dceb; --admin-gold: #ffcf5a;");
  });
  it("사진 위 글 규칙 없음", () => {
    expect(css).not.toContain("ds-admin-band-credit");
    expect(src("src/components/admin/admin-photo-band.tsx")).toContain('alt=""');
  });
});
