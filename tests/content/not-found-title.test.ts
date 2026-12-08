/**
 * 없는 주소 화면의 탭 제목(2026-12-08, Claude-test 운영 공개 화면 점검 TEST-PROD-PUBLIC-FLOW-16810D92).
 * 루트 template "%s | 작심천일"에 넣을 제목이 본문 제목과 같아야 한다.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import NotFound, { metadata } from "@/app/not-found";
import { metadata as rootMetadata } from "@/app/layout";

describe("없는 주소 화면 탭 제목", () => {
  it("metadata 제목이 본문 제목과 같다", () => {
    expect(metadata.title).toBe("페이지를 찾을 수 없습니다");
    const html = renderToStaticMarkup(createElement(NotFound));
    expect(html).toMatch(/<h1[^>]*>페이지를 찾을 수 없습니다<\/h1>/);
  });
  it("루트 template로 「페이지를 찾을 수 없습니다 | 작심천일」이 된다", () => {
    const t = rootMetadata.title as { template: string };
    expect(t.template.replace("%s", String(metadata.title))).toBe("페이지를 찾을 수 없습니다 | 작심천일");
  });
});
