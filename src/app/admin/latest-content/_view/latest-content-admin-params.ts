/** 최신콘텐츠 노출 관리 주소 값 해석(서버·화면 공용, 서버 모듈 아님). */
export const firstParam = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** 중지 글 쪽 번호(계약 r4 6절): 1~1000 정수 글자만("2"). 그 밖은 null이고 첫 응답으로 그린다. */
export function parseHiddenPage(v: string | string[] | undefined): number | null {
  const s = firstParam(v);
  if (!s || !/^[1-9][0-9]{0,3}$/.test(s)) return null;
  const n = Number(s);
  return n <= 1000 ? n : null;
}

export const ADMIN_LATEST_PATH = "/admin/latest-content";

/** 거르기 주소: 채널·중지됨만. 쪽 번호는 붙이지 않는다(첫 응답). */
export function adminFilterHref(channel: string | null, hiddenOnly: boolean): string {
  const q = new URLSearchParams();
  if (channel) q.set("channel", channel);
  if (hiddenOnly) q.set("hidden", "1");
  const s = q.toString();
  return s ? `${ADMIN_LATEST_PATH}?${s}` : ADMIN_LATEST_PATH;
}

/** 오래된 중지 글 쪽 주소(계약 r4 6절 제안 모양). */
export const adminHiddenPageHref = (channel: string, page: number) => `${ADMIN_LATEST_PATH}?channel=${encodeURIComponent(channel)}&hidden=1&hiddenPage=${page}`;
