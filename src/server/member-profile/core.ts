/**
 * 내 정보 이름·휴대폰(본인 한정) — 입력 검사와 읽기·저장(의존성 주입, 시험 대상).
 * DB: 20261203040000_member_contacts.sql(본인 함수 두 개, auth.uid() 기준). 세션 client로 부른다(관리자 우회 없음).
 * 번호와 이름은 주소·로그·감사 기록에 싣지 않는다.
 */
export const PROFILE_NOTICES = ["saved", "invalid_name", "invalid_phone", "save_failed"] as const;
export type ProfileNotice = (typeof PROFILE_NOTICES)[number];

export type RpcLike = { rpc(fn: string, params?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };
export type ProfileDeps = { getClient: () => Promise<RpcLike | null> };
export type MyContact = { status: "ok"; fullName: string | null; phone: string | null } | { status: "error" };

const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/; // DB [[:cntrl:]]와 같은 범위(C1 포함)
/** 이름에서 어디에 있든 지우는 보이지 않는 글자(DB migration 20261204000000과 같은 목록, ZWJ는 빼고 한글 채움 문자는 넣음): U+00AD, U+115F, U+1160, U+180E, U+200B, U+200C, U+200E, U+200F, U+202A~U+202E, U+2060~U+2064, U+2066~U+2069, U+3164, U+FEFF, U+FFA0 */
const INVISIBLE_RE = /[\u00AD\u115F\u1160\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFEFF\uFFA0]/g;
/** 이름 앞뒤에서만 걷는 글자(DB와 같은 목록): 탭·줄바꿈·세로탭·폼피드·CR·스페이스, U+00A0, U+1680, U+2000~U+200A, U+200D(ZWJ, 글자 사이는 남김), U+2028, U+2029, U+202F, U+205F, U+3000 */
const EDGE_SPACE_RE = /^[\t\n\u000B\f\r \u00A0\u1680\u2000-\u200A\u200D\u2028\u2029\u202F\u205F\u3000]+|[\t\n\u000B\f\r \u00A0\u1680\u2000-\u200A\u200D\u2028\u2029\u202F\u205F\u3000]+$/g;
const MOBILE_RE = /^01[016789]\d{7,8}$/;

/** 이름: 앞뒤 공백 제거, 빈 값은 null, 40자 이하, 제어 문자 없음. */
export function parseFullName(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (v === null || v === undefined) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false };
  const t = v.replace(INVISIBLE_RE, "").replace(EDGE_SPACE_RE, "");
  if (t === "") return { ok: true, value: null };
  return [...t].length <= 40 && !CONTROL_RE.test(t) ? { ok: true, value: t } : { ok: false };
}

/** 휴대폰: 공백·하이픈·점·괄호를 빼고 +82는 0으로. 국내 휴대폰(01X, 10~11자리)만. 빈 값은 null(저장된 번호 지움). */
export function normalizePhone(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (v === null || v === undefined) return { ok: true, value: null };
  if (typeof v !== "string" || v.length > 40) return { ok: false };
  let d = v.replace(/[\s\-.()]/g, "");
  if (d === "") return { ok: true, value: null };
  if (d.startsWith("+82")) d = "0" + d.slice(3).replace(/^0/, "");
  return MOBILE_RE.test(d) ? { ok: true, value: d } : { ok: false };
}

/** 화면 표시용 010-1234-5678 */
export function formatPhone(digits: string): string {
  return digits.length === 11 ? `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}` : `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
}

function row(data: unknown): { full_name: unknown; phone: unknown } | null {
  const first = Array.isArray(data) ? data[0] : null;
  return first && typeof first === "object" ? (first as { full_name: unknown; phone: unknown }) : null;
}
const strOrNull = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);

export async function readMyContact(deps: ProfileDeps): Promise<MyContact> {
  try {
    const client = await deps.getClient();
    if (!client) return { status: "error" };
    const res = await client.rpc("member_read_my_contact");
    if (res.error || !Array.isArray(res.data)) return { status: "error" };
    const r = row(res.data);
    return { status: "ok", fullName: strOrNull(r?.full_name), phone: strOrNull(r?.phone) };
  } catch {
    return { status: "error" };
  }
}

export async function saveMyContact(deps: ProfileDeps, form: { get(name: string): unknown }): Promise<ProfileNotice> {
  const name = parseFullName(form.get("name"));
  if (!name.ok) return "invalid_name";
  const phone = normalizePhone(form.get("phone"));
  if (!phone.ok) return "invalid_phone";
  try {
    const client = await deps.getClient();
    if (!client) return "save_failed";
    const res = await client.rpc("member_save_my_contact", { p_full_name: name.value, p_phone: phone.value });
    return res.error ? "save_failed" : "saved";
  } catch {
    return "save_failed";
  }
}
