import { describe, expect, it, vi } from "vitest";
import { importLibraryDocument } from "@/app/admin/publish/_source/library-actions";
import { readLibraryDocText } from "@/server/library/service";

vi.mock("@/server/library/service", () => ({ readLibraryDocText: vi.fn() }));

describe("공통 원문에 자료실 문서 불러오기", () => {
  it("본인 자료실 읽기를 쓰고 문서의 태그와 줄바꿈을 안전한 본문 HTML로 옮긴다", async () => {
    vi.mocked(readLibraryDocText).mockResolvedValueOnce({ ok: true, title: "문서 제목", text: "첫 줄\n<script>&\n\n끝" });
    await expect(importLibraryDocument("document-id")).resolves.toEqual({
      ok: true, title: "문서 제목", bodyHtml: "<p>첫 줄<br>&lt;script&gt;&amp;</p>\n<p>끝</p>",
    });
    expect(readLibraryDocText).toHaveBeenCalledWith({ id: "document-id" });
  });

  it("권한 없음과 문서 없음은 같은 안내로 처리하고 빈 문서는 넣지 않는다", async () => {
    vi.mocked(readLibraryDocText)
      .mockResolvedValueOnce({ ok: false, code: "denied" })
      .mockResolvedValueOnce({ ok: false, code: "not_found" })
      .mockResolvedValueOnce({ ok: true, title: "빈 문서", text: " " });
    const denied = await importLibraryDocument("different-owner");
    expect(denied).toMatchObject({ ok: false });
    await expect(importLibraryDocument("missing")).resolves.toEqual(denied);
    await expect(importLibraryDocument("empty")).resolves.toMatchObject({ ok: false, message: "문서에 불러올 글이 없습니다." });
  });
});
