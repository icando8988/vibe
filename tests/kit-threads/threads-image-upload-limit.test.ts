import { describe, expect, it } from "vitest";
import { THREADS_IMAGE_LIMIT_BYTES, threadsImageSizeError } from "@/kits/threads/lib/threads/imageUpload";

describe("쓰레드 사진 파일 상한", () => {
  it("기존 상한을 1바이트 넘는 파일과 8MB까지 통과시킨다", () => {
    expect(THREADS_IMAGE_LIMIT_BYTES).toBe(8_000_000);
    expect(threadsImageSizeError(5 * 1024 * 1024 + 1)).toBeNull();
    expect(threadsImageSizeError(8_000_000)).toBeNull();
  });

  it("상한을 1바이트 넘는 파일과 빈 파일을 차단한다", () => {
    expect(threadsImageSizeError(8_000_001)).toMatch(/8MB/);
    expect(threadsImageSizeError(0)).toMatch(/크기/);
  });
});
