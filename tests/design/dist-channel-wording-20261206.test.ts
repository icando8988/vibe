import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * DESIGN-DIST-CHANNEL-WORDING(2026-12-06, IT12master msg_b84d32ad9948): 콘텐츠 배포 채널이 블로그·Threads 둘로 줄어
 * 관리 화면의 '세 채널' 문구를 숫자 없는 말로 바꿈. 공개 화면 피드 문구는 범위 밖.
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("콘텐츠 배포 관리 화면 채널 문구", () => {
  it("대시보드 설명·띠", () => {
    const s = src("src/app/admin/distribution/page.tsx");
    expect(s.split("콘텐츠와 채널별 현재 상태를 한눈에 봅니다.").length - 1).toBe(2);
    expect(s).not.toContain("세 채널");
  });
  it("콘텐츠 목록 설명", () => {
    const s = src("src/app/admin/distribution/contents/page.tsx");
    expect(s).toContain("원문을 고르면 채널별 초안과 검토 상태를 함께 봅니다.");
    expect(s).not.toContain("세 채널");
  });
  it("콘솔 부제", () => {
    expect(src("src/components/distribution-console/console-shell.tsx")).toContain("<small>원문 하나에서 여러 채널로</small>");
  });
});
