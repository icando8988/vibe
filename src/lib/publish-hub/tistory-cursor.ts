/**
 * 티스토리 대기 목록 다음 위치(after_at, after_id) 검사. 화면(주소 읽기)과 서버(publish-hub core)가 같은 규칙을 쓴다.
 * R3(Codex-master msg_aae22e8d3887, Codex-test R2 검수): Date.parse는 "12" 같은 글도 날짜로 받아 DB가 22007로 거절했다.
 * 이제 DB가 jsonb로 내보내는 timestamptz 모양만 받는다. 예: 2026-11-01T00:10:00.123456+00:00
 * - 날짜와 시각 사이 T, 초까지 필수, 소수 초 1~6자리(DB는 끝 0을 지워 내보냄), 오프셋 ±HH:MM 또는 ±HH:MM:SS(Z 없음)
 * - 달력에 없는 날(2월 30일), 0년, 24시 이상, 오프셋 16시간 이상은 거절(DB가 받지 않는 값)
 * - 글자는 바꾸지 않고 그대로 돌려준다(마이크로초와 오프셋 원문 보존).
 * 순수 함수만 둔다(서버 전용 모듈 아님).
 */
export const HUB_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DB_TIMESTAMPTZ_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/;

/** DB가 내보내는 timestamptz 글인지. 모양과 달력 범위를 함께 본다. */
export function isDbTimestamptz(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = DB_TIMESTAMPTZ_RE.exec(v);
  if (!m) return false;
  const n = (i: number) => Number(m[i] ?? "0");
  const y = n(1), mo = n(2), d = n(3), h = n(4), mi = n(5), s = n(6), oh = n(8), om = n(9), os = n(10);
  if (y < 1 || mo < 1 || mo > 12 || d < 1) return false;
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate(); // 그달 마지막 날(Date.UTC 연도 0~99 보정은 마지막 날 계산에 영향 없음)
  if (d > days || h > 23 || mi > 59 || s > 59) return false;
  return oh <= 15 && om <= 59 && os <= 59;
}

export type TistoryQueueCursor = { waitingSince: string; targetId: string };

/** 다음 위치가 둘 다 바른지(서버 입력 검사용). */
export const isTistoryQueueCursor = (c: { waitingSince?: unknown; targetId?: unknown } | null | undefined): c is TistoryQueueCursor =>
  !!c && typeof c.targetId === "string" && HUB_UUID_RE.test(c.targetId) && isDbTimestamptz(c.waitingSince);

/** 주소 값에서 다음 위치를 읽는다. 하나라도 없거나, 여러 번 들어왔거나, 모양이 틀리면 null(처음 목록). */
export function parseTistoryQueueCursor(sp: Record<string, string | string[] | undefined>): TistoryQueueCursor | null {
  const c = { waitingSince: sp.after_at, targetId: sp.after_id };
  return isTistoryQueueCursor(c) ? { waitingSince: c.waitingSince, targetId: c.targetId } : null;
}
