/**
 * HOME-05 도전자 소개 — 승인된 항목만 통과시키는 게이트(Design HOME-A-ABOUT-PROTO-20261123 §1·§4).
 * - 항목마다 공개 승인일(YYYY-MM-DD)이 있어야 표시한다. 승인 안 된 항목은 빈 칸·"확인 중" 없이 아예 그리지 않는다.
 * - 인용은 출처가 이름이므로 이름이 승인된 경우에만 보인다.
 * - 이력이 0개면 "달려온 길" 소제목도 그리지 않는다(컴포넌트 책임, 여기서는 빈 배열).
 * 실제 이름·사진·이력 값은 공개 동의·사실 확인 뒤 PROFILE_SOURCE에 승인일과 함께 넣는다. 승인되지 않은 항목은 넣지 않는다.
 */

import { safeReturnTo } from "@/lib/domain/input";

export type Approved<T> = { value: T; approvedAt: string };

export type ProfilePhoto = { src: string; alt: string; width: number; height: number; credit: string | null };
export type CareerItem = { count: string; label: string };

export type ChallengerProfileSource = {
  photo?: Approved<ProfilePhoto> | null;
  name?: Approved<string> | null;
  alias?: Approved<string> | null;
  quote?: Approved<string> | null;
  intro?: Approved<string> | null;
  career?: ReadonlyArray<Approved<CareerItem> | null>;
};

export type ProfileState = "none" | "partial" | "full";

export type VisibleProfile = {
  state: ProfileState;
  photo: ProfilePhoto | null;
  name: string | null;
  alias: string | null;
  quote: string | null;
  intro: string | null;
  career: CareerItem[];
};

/**
 * 주인님 공개 승인 2026-12-02("공개해", Design msg_4adf50ab78ed 전달, Master task_ff75fdbc2575).
 * 값은 Design HOME-05-ABOUT-TEMP-CONTENT-PROTO-20261128 §1 임시값(기획안 근거)이다.
 * - 이름은 닉네임 "원더풀"만(11/28 결정: 실명 미공개). 아호는 없다.
 * - 사진은 없다(HOME-04 실사 대기). 출생연도는 넣지 않는다.
 * - "달려온 길" 이력은 본인 확인 전 자료라 넣지 않는다(Master: 미확인 이력 노출 금지). 확인되면 승인일과 함께 career에 더한다.
 */
const OWNER_APPROVED_AT = "2026-12-02";
export const PROFILE_SOURCE: ChallengerProfileSource = {
  name: { value: "원더풀", approvedAt: OWNER_APPROVED_AT },
  quote: { value: "내 인생의 선택은 내가 하며 산다", approvedAt: OWNER_APPROVED_AT },
  intro: {
    value: "경비원으로 일하며 천 일 동안 하루 38.5km씩 달려 자전거 세계일주를 준비합니다. 부산항에서 출발해 13구간을 잇는 여정입니다.",
    approvedAt: OWNER_APPROVED_AT,
  },
};

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function validDate(s: unknown): boolean {
  if (typeof s !== "string") return false;
  const m = ISO_DATE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function nonEmpty(s: unknown): s is string {
  return typeof s === "string" && s.trim().length > 0;
}

function text(f: Approved<string> | null | undefined): string | null {
  return f && validDate(f.approvedAt) && nonEmpty(f.value) ? f.value.trim() : null;
}

/**
 * 같은 출처의 루트 상대 경로만 허용한다(RUN-PROFILE-GATE-R2).
 * 로그인 복귀 경로 검사(safeReturnTo)를 재사용해 //host, 역슬래시, 제어문자, %2f·%5c 우회, 점 세그먼트 정규화로
 * 다른 출처가 되는 경우를 막는다. 정규화 결과가 입력과 글자 하나라도 다르면(앞뒤 공백, /../ 등) 거부한다.
 */
export function isSameOriginRootPath(src: unknown): src is string {
  if (typeof src !== "string" || !src.startsWith("/")) return false;
  return safeReturnTo(src, "") === src;
}

/** 사진 치수는 양의 안전 정수만(RUN-PROFILE-GATE-R3). Infinity·NaN·소수·문자열 "800"을 막는다. */
function isPositiveSafeInt(n: unknown): n is number {
  return Number.isSafeInteger(n) && (n as number) > 0;
}

function photoOf(f: Approved<ProfilePhoto> | null | undefined): ProfilePhoto | null {
  if (!f || !validDate(f.approvedAt)) return null;
  const p = f.value;
  // 정보성 alt가 없는 사진은 승인돼도 내보내지 않는다(Design §4).
  if (!isSameOriginRootPath(p?.src) || !nonEmpty(p.alt) || !isPositiveSafeInt(p.width) || !isPositiveSafeInt(p.height)) return null;
  return { src: p.src, alt: p.alt.trim(), width: p.width, height: p.height, credit: nonEmpty(p.credit) ? p.credit.trim() : null };
}

export function visibleProfile(src: ChallengerProfileSource = PROFILE_SOURCE): VisibleProfile {
  const name = text(src.name);
  const photo = photoOf(src.photo);
  const alias = name ? text(src.alias) : null; // 아호는 이름 옆에만 붙는다
  const quote = name ? text(src.quote) : null;
  const intro = text(src.intro);
  const allCareer = src.career ?? [];
  const career = allCareer
    .filter((c): c is Approved<CareerItem> => !!c && validDate(c.approvedAt) && nonEmpty(c.value?.count) && nonEmpty(c.value?.label))
    .map((c) => ({ count: c.value.count.trim(), label: c.value.label.trim() }));

  const shown = [photo, name, alias, quote, intro].filter((x) => x !== null).length + career.length;
  const declared = (["photo", "name", "alias", "quote", "intro"] as const).filter((k) => src[k] != null).length + allCareer.length;
  const state: ProfileState = shown === 0 ? "none" : shown === declared && name !== null && photo !== null ? "full" : "partial";
  return { state, photo, name, alias, quote, intro, career };
}
