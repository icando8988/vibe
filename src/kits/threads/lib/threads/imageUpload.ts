// Meta Threads 이미지 규격의 8 MB를 바이트 단위로 적용한다.
export const THREADS_IMAGE_LIMIT_MB = 8;
export const THREADS_IMAGE_LIMIT_BYTES = THREADS_IMAGE_LIMIT_MB * 1_000_000;

export function threadsImageSizeError(size: number): string | null {
  if (!Number.isSafeInteger(size) || size <= 0) return "이미지 파일 크기를 확인해 주세요.";
  return size > THREADS_IMAGE_LIMIT_BYTES ? `각 이미지 크기는 ${THREADS_IMAGE_LIMIT_MB}MB를 넘을 수 없습니다.` : null;
}
