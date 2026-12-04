/**
 * 처리방침·약관 내부 시안 화면, 꼬리말 링크, 가입 동의 칸 A안(Front task_1cc7e7832306).
 * 근거: Design DESIGN-SIGNUP-PRIVACY-BASELINE-20261202, DESIGN-PRIVACY-PLACEHOLDER-VALUES-20261202, 주인님 12-02 동의 칸 "A안으로 해".
 * 단정: 모든 임시값 옆 "(임시)", "내부 시안 · 공개 금지" 띠, 검색 비노출, 세 칸 각각 필수, 칸 이름·값이 서버 동의 검사와 같음.
 * getViewer·서버 액션은 가짜로 바꾼다. 네트워크·Supabase·메일 없음.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

const viewer: { current: Viewer } = { current: { kind: "anonymous", reason: "not_signed_in" } };
vi.mock("@/lib/auth/viewer", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/auth/viewer")>()), getViewer: async () => viewer.current }));
vi.mock("@/app/login/actions", () => ({
  signInWithPassword: async () => {},
  signUpWithPassword: async () => {},
  requestPasswordReset: async () => {},
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

const privacy = await import("@/app/privacy/page");
const terms = await import("@/app/terms/page");
const { default: LoginPage } = await import("@/app/login/page");
const { SiteFooter } = await import("@/components/site-footer");
const { POLICY_HOSTING, POLICY_TEMP } = await import("@/components/policy-draft");
const { CONSENT_FIELDS } = await import("@/app/login/signup-consent");

const NBSP = "&nbsp;";
const TEMP = `${NBSP}<span class="ds-temp-tag">(임시)</span>`;
// 공개 전 배포에서도 가입 동의 칸 링크로 열리는 초안(Master msg_5f1ea1d82bd9): "공개 금지" 대신 "확정 전 초안"
const BANNER = '<div class="ds-draft-banner" role="note"><strong class="ds-draft-banner-title">확정 전 초안</strong>';
const html = (C: () => ReactElement) => renderToStaticMarkup(createElement(C)).replace(/\u00a0/g, NBSP);
const login = async (params: Record<string, string>) =>
  renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve(params) })).replace(/\u00a0/g, NBSP);
const EMAIL_HTML = "icando8988@<wbr/>gmail.<wbr/>com";

/** 동의 라벨 가운뎃점 묶음(Dots): 점 앞 조각과 점만 nowrap span으로 감싼다 */
const nowrapDots = (s: string) => s.replace(/([^\s·]+·)/g, '<span style="white-space:nowrap">$1</span>');

describe("처리방침 내부 시안 화면", () => {
  const h = html(privacy.default);

  it("맨 위에 눈에 띄는 '확정 전 초안' 띠, '공개 금지'·'배포하지 않습니다' 없음, 검색 비노출", () => {
    for (const old of ["공개 금지", "공개하거나 배포하지 않습니다", "내부 시안"]) expect([old, h.includes(old)]).toEqual([old, false]);
    expect(h.indexOf(BANNER)).toBeGreaterThan(-1);
    expect(h.indexOf(BANNER)).toBeLessThan(h.indexOf("1. 처리 목적"));
    expect(privacy.metadata.robots).toEqual({ index: false, follow: false });
  });

  it("임시값(시행일)은 바로 뒤에 (임시), 확정된 문의 메일, 보호책임자, 저장 지역, 서버 함수 지역에는 (임시)가 없다", () => {
    expect(h).toContain(`<dd>${POLICY_HOSTING}</dd>`);
    expect(h).toContain("보호책임자: 원민철</li>");
    expect(h).not.toContain("작심천일 운영자");
    expect(h).toContain(`연락처: ${EMAIL_HTML}</li>`);
    expect(h).not.toContain(EMAIL_HTML + TEMP);
    expect(h).not.toContain("example.com");
    // 운영 지역(Master msg_57fd9c26f9e7, msg_e74d4b9a8347): Supabase 서울은 대시보드 확인 값, Vercel 서버 함수 서울(icn1)은 적용·READY 확인 값.
    expect(h).toContain("<dd>Supabase, 회원 정보 저장 지역 서울</dd>");
    expect(h).not.toContain("Supabase Inc."); // 계약 법인 미확인(Backend §4.5)
    expect(h).not.toContain("운영 설정 미확인");
    expect(h).toContain("<dd>Vercel Inc., 사이트 서버 실행 지역 서울</dd>");
    expect(h).not.toContain("iad1");
    // 확인한 범위만 단정하고, 로그·백업 지역과 보관 기간 등 국외 이전 세부는 (확인 필요)(Master msg_1228e49162e0)
    expect(h).toContain(`두 서비스 모두 국외 사업자입니다. 이 사이트의 회원 정보는 서울 지역에 저장하고, 사이트 서버도 서울 지역에서 실행합니다. 이와 별도로 제공사의 처리 조건에 따라 시스템 로그 등은 다른 나라에서 처리될 수 있고, Vercel의 주요 처리 시설은 미국에 있습니다. 그래서 이용 과정에서 개인정보가 국외로 옮겨질 수 있습니다. Supabase의 계약 법인, 로그가 저장되는 나라, Vercel 백업의 보관 위치와 기간, Vercel 처리 조건이 지금 요금제에 적용되는지는 아직 확인하지 않았습니다.${NBSP}<span class="ds-temp-tag">(확인 필요)</span>`);
    expect(h).not.toContain("로그와 백업의 저장 지역은 서울");
    expect(h).not.toContain("저장 지역 미국");
    expect(h).toContain(`<span class="ds-date-tbd">${POLICY_TEMP.effectiveDate}</span>${TEMP}`);
    // 기본안의 '확인 필요' 칸은 남지 않는다. 탈퇴·파기의 확인 전 자리 두 곳만 (확인 필요) 표시(Master msg_66b747ff9ba4)
    expect(h.split("확인 필요").length - 1).toBe(4); // 탈퇴 범위, 파기 방식, 로그 저장 나라, 처리 기한
    expect(h.split('<span class="ds-temp-tag">(확인 필요)</span>').length - 1).toBe(4);
  });

  it("운영 사실(Backend BE-POLICY-OPS-FACTS-20261202): 탈퇴 범위와 관리자 예외, 백업 없음, 처리 기한 미확정", () => {
    expect(h).toContain(`탈퇴는 아래 연락처로 메일을 보내 요청하면 운영자가 직접 지웁니다. 일반 회원은 계정, 회원 정보, 역할, 접속 IP가 담긴 접속 세션이 함께 지워집니다. 이미 발급된 로그인 정보는 만료될 때까지 쓸 수 있습니다. 관리자 계정은 운영 작업 기록과 연결돼 있으면 그 기록을 정리하기 전까지 삭제가 제한될 수 있습니다. 데이터베이스 안에 남을 수 있는 계정 이용 기록이 탈퇴 뒤에도 남는지와 법령에 따라 따로 보관할 정보는 아직 확인하지 않았습니다.${NBSP}<span class="ds-temp-tag">(확인 필요)</span>`);
    expect(h).toContain(`전자 파일은 데이터베이스에서 삭제하고, 종이 문서는 만들지 않습니다. 지금은 데이터베이스 자동 백업을 쓰지 않습니다. 백업을 도입하면 보관 기간과 지역을 이 방침에 적습니다. 서비스 제공사 저장 장치의 물리적 파기 방식은 아직 확인하지 않았습니다.${NBSP}<span class="ds-temp-tag">(확인 필요)</span>`);
    expect(h).toContain(`아래 연락처로 메일을 보내면 처리합니다. 처리 기한은 아직 확정하지 않았습니다.${NBSP}<span class="ds-temp-tag">(확인 필요)</span>`);
    expect(h).not.toContain("10일 안에 처리합니다");
    // 확정하지 않을 것: 로그 저장 나라, 물리 파기 방식, 처리 기한. 프로젝트 전체 삭제 문구는 회원 탈퇴와 섞지 않는다.
    for (const s of ["복구할 수 없", "365일", "30일 안 삭제", "프로젝트 전체", "로그는 서울", "로그는 미국"]) expect([s, h.includes(s)]).toEqual([s, false]);
  });

  it("쉬운 말: 화면 글에 근거 메모, 지역 코드, 요금제 상품 이름, 개발 용어가 없고, 인증 기록은 계정 이용 기록으로 쓴다(Design 문구안, Backend §4.8)", () => {
    for (const s of ["대시보드 확인", "icn1", "Hobby", "주 DB", "주 데이터베이스", "서버 함수", "API와 DB", "인증 감사", "제공사 로그 화면", "로그인 기록"]) expect([s, h.includes(s)]).toEqual([s, false]);
    expect(h).toContain("<dd>서비스 접속과 데이터베이스 처리 기록 1일, 계정 이용 기록(가입, 로그인, 로그아웃, 비밀번호 변경, 계정 삭제 등) 24시간. 지금 쓰는 무료 요금제 기준</dd>");
    expect(h).toContain("<dd>사이트 실행 기록 1시간. 지금 쓰는 무료 요금제 기준</dd>");
    expect(h).toContain("데이터베이스 안에 남을 수 있는 계정 이용 기록이 탈퇴 뒤에도 남는지와");
  });

  it("국외 사업자 공식 개인정보 문의 창구(Backend BE-POLICY-OPS-FACTS-20261202 §4.5)", () => {
    expect(h).toContain("<dt>개인정보 문의</dt><dd>privacy@<wbr/>supabase.<wbr/>com</dd>");
    expect(h).toContain('<dt>개인정보 문의</dt><dd>privacy@<wbr/>vercel.<wbr/>com, 요청 센터 <span style="white-space:nowrap">datarequest.</span><wbr/><span style="white-space:nowrap">vercel.</span><wbr/><span style="white-space:nowrap">com/privacy</span></dd>');
    expect(h).not.toContain("privacy@supabase.io");
    // 확정하지 않을 것: 주소, 백업 보관 기간, 로그 저장 나라 단정
    for (const s of ["Covina", "Barranca", "Pte. Ltd.", "로그는 미국", "로그는 서울", "백업은 전 세계"]) expect([s, h.includes(s)]).toEqual([s, false]);
  });

  it("기본안 13개 항목 순서 그대로", () => {
    const titles = [...h.matchAll(/<h2 id="[a-z0-9-]+">(\d+)\. ([^<]+)<\/h2>/g)].map((m) => `${m[1]}. ${m[2]}`);
    expect(titles).toEqual([
      "1. 처리 목적", "2. 처리 항목", "3. 보유 기간", "4. 제3자 제공", "5. 처리 위탁과 국외 이전", "6. 파기 절차와 방법",
      "7. 이용자의 권리와 행사 방법", "8. 만 14세 미만", "9. 쿠키", "10. 안전성 확보 조치", "11. 개인정보 보호책임자와 문의처",
      "12. 권익 침해 구제", "13. 변경",
    ]);
  });

  it("메일 주소는 글자로만 보이고 mailto 링크를 만들지 않는다(한 묶음 공개 전)", () => {
    expect(h).not.toContain("mailto:");
  });
});

describe("이용약관 내부 시안 화면", () => {
  const h = html(terms.default);

  it("띠, 검색 비노출, '조항 문장 없음'·'내부 작성 단계' 안내는 없다", () => {
    expect(h).toContain(BANNER);
    expect(terms.metadata.robots).toEqual({ index: false, follow: false });
    for (const old of ["조항 문장은 아직 없습니다", "내부 작성 단계", "공개 금지"]) expect([old, h.includes(old)]).toEqual([old, false]);
  });

  it("Master 초안 v1.0.0(6f759adc)의 11개 조 조항 문장, '담을 내용' 뼈대 없음, 미확정 메모 3곳 (확인 필요)", () => {
    expect(h).not.toContain("담을 내용");
    expect(h.match(/<h2 id="[a-z-]+">제\d+조 /g)).toHaveLength(11);
    expect(h.split('<span class="ds-temp-tag">(확인 필요)</span>').length - 1).toBe(3);
    expect(h).toContain('<p class="ds-muted">시행일은 실제 공개일로 표시합니다.</p>');
    expect(h.match(/<ol><li>/g)).toHaveLength(2); // 차례 + 제5조 준수사항
  });

  it("시행일 뒤에 (임시), 탈퇴 문의 주소는 확정 메일이라 (임시) 없음, 승인 기준 줄은 없다(자동 가입)", () => {
    expect(h).not.toContain("승인 기준");
    expect(h).toContain("새 일반 회원은 이메일 확인을 마치면 활성화됩니다."); // 주인님 12-02 자동 가입
    expect("approvalRule" in POLICY_TEMP).toBe(false);
    // 탈퇴는 메일 문의 뒤 운영자 직접 처리(Master 초안 제9조), 문의 메일은 확정값이라 (임시) 없음
    expect(h).toContain(`이용자가 계정 탈퇴를 요청하려면 ${EMAIL_HTML}으로 문의할 수 있으며, 현재 운영자가 직접 처리합니다.`);
    expect(h).toContain(`약관 또는 계정 이용에 관한 문의는 ${EMAIL_HTML}으로 할 수 있습니다.</p>`);
    expect(h).not.toContain("example.com");
    expect(h).toContain(`${POLICY_TEMP.effectiveDate}</span>${TEMP}`);
  });
});

describe("꼬리말 정책 링크", () => {
  // 가입 공개·정책 공개 단계 꼬리말(Design DESIGN-FOOTER-SIGNUP-OPEN-COPY-20261203). 정책 공개 배포에서만 들어간다.
  it("정책 공개 단계: 꼬리말에 약관·처리방침 링크 줄(처리방침 굵게), (내부 시안) 표시 없음, 거래·결제 미제공 안내 유지", () => {
    const f = renderToStaticMarkup(createElement(SiteFooter));
    expect(f).toContain('<p class="ds-policy-links"><a href="/terms">이용약관</a>');
    expect(f).toContain('<a href="/privacy"><strong>개인정보 처리방침</strong></a>');
    expect(f).not.toContain("(내부 시안)");
    expect(f).not.toContain("확정 후 안내합니다.");
    expect(f).toContain("취소 및 환불 정책은 거래를 시작할 때 안내합니다. 지금은 거래와 결제를 제공하지 않습니다.");
  });
});

describe("가입 동의 칸 A안", () => {
  it("가입 양식 안, 비밀번호 확인 뒤·가입 단추 앞에 따로 필수인 칸 세 개", async () => {
    const h = await login({ mode: "signup" });
    const boxes = [...h.matchAll(/<input type="checkbox"[^>]*>/g)].map((m) => m[0]);
    expect(boxes).toHaveLength(3);
    for (const [i, f] of CONSENT_FIELDS.entries()) {
      expect(boxes[i]).toBe(`<input type="checkbox" id="${f.id}" required="" name="${f.name}" value="yes"/>`);
      expect(h).toContain(`<label for="${f.id}"><span class="ds-consent-req">필수</span> ${nowrapDots(f.label)}</label>`);
    }
    expect(new Set(CONSENT_FIELDS.map((f) => f.name)).size).toBe(3);
    const pw2 = h.indexOf('id="signup-password-confirm"');
    const fs = h.indexOf('<fieldset class="ds-consent"');
    const submit = h.indexOf('<button class="ds-auth-submit" type="submit">회원가입');
    expect(pw2).toBeLessThan(fs);
    expect(fs).toBeLessThan(submit);
    expect(h).not.toContain("모두 동의");
  });

  it("보기 링크는 약관·처리방침 화면으로, 새 창 안내를 숨은 글로", async () => {
    const h = await login({ mode: "signup" });
    expect(h).toContain('<a class="ds-consent-view" target="_blank" rel="noopener" href="/terms">약관 보기<span class="ds-visually-hidden"> (새 창에서 열림)</span></a>');
    expect(h).toContain('<a class="ds-consent-view" target="_blank" rel="noopener" href="/privacy">처리방침 보기<span class="ds-visually-hidden"> (새 창에서 열림)</span></a>');
  });

  it("공개 모양 안내(Master msg_264d881a2e7d): 시안 표시 없이 세 칸 모두 필요하다는 안내, '미연결' 문장은 없다", async () => {
    const h = await login({ mode: "signup" });
    expect(h).toContain('<fieldset class="ds-consent" aria-describedby="signup-consent-note">');
    expect(h).toContain('<p id="signup-consent-note" class="ds-consent-note">세 칸을 모두 체크해야 가입할 수 있습니다.</p>');
    expect(h).not.toContain("signup-consent-draft");
    expect(h).not.toContain("ds-consent-draft");
    expect(h).not.toContain("공개 금지");
    expect(h).not.toContain("연결되지 않았습니다");
  });

  it("로그인·비밀번호 찾기 화면에는 동의 칸이 없다", async () => {
    for (const mode of ["login", "reset"]) expect(await login({ mode })).not.toContain('type="checkbox"');
  });

  it("화면 칸 이름과 체크 값이 서버 동의 검사(BE-SIGNUP-CONSENT-GUARD)와 글자 그대로 같다", async () => {
    const guard = await import("@/app/login/signup-consent-guard");
    expect(CONSENT_FIELDS.map((f) => f.name)).toEqual([...guard.SIGNUP_CONSENT_FIELDS]);
    expect(guard.SIGNUP_CONSENT_CHECKED).toBe("yes");
    const h = await login({ mode: "signup" });
    for (const f of CONSENT_FIELDS) expect(h).toContain(`name="${f.name}" value="${guard.SIGNUP_CONSENT_CHECKED}"`);
    // 화면에서 세 칸을 모두 체크한 양식 값은 서버 판정을 통과하고, 하나라도 빠지면 통과하지 못한다
    const fd = (names: readonly string[]) => { const f = new FormData(); for (const n of names) f.append(n, guard.SIGNUP_CONSENT_CHECKED); return f; };
    const names = CONSENT_FIELDS.map((f) => f.name);
    expect(guard.hasRequiredSignupConsents(fd(names))).toBe(true);
    for (const n of names) expect([n, guard.hasRequiredSignupConsents(fd(names.filter((x) => x !== n)))]).toEqual([n, false]);
  });

  // 서버 가입 처리(src/app/login/actions.ts)는 Backend 묶음 C 서버 판에서 합쳐 skip을 풀었다.
  it("가입 서버 동작은 가입 요청 전에 동의 검사를 한다(실패면 consent_required)", () => {
    const actions = readFileSync(join(process.cwd(), "src/app/login/actions.ts"), "utf8");
    const check = actions.indexOf("hasRequiredSignupConsents(formData)");
    expect(check).toBeGreaterThan(actions.indexOf("export async function signUpWithPassword"));
    expect(check).toBeLessThan(actions.indexOf("auth.signUp("));
    expect(actions.slice(check, check + 200)).toContain('"consent_required"');
  });
});

describe("소스 규칙", () => {
  it("300px 이하 초안 띠: 좌우 여백 .5rem, 테두리 2px(Design 묶음 C 권고 1, 160px 마침표 줄머리)", () => {
    const css = readFileSync(join(process.cwd(), "src/styles/design.css"), "utf8");
    const block = css.slice(css.indexOf("@media (max-width: 300px) {\n  .ds-draft-banner"));
    expect(block.split("\n")[1]).toContain(".ds-draft-banner { padding: .8rem .5rem; border-width: 2px; }");
  });
  it("보이지 않는 줄 안 바뀜 공백 글자를 소스에 쓰지 않는다", () => {
    for (const f of ["src/components/policy-draft.tsx", "src/app/privacy/page.tsx", "src/app/terms/page.tsx", "src/app/login/signup-consent.tsx", "src/components/site-footer.tsx"]) {
      expect(readFileSync(join(process.cwd(), f), "utf8")).not.toContain(String.fromCharCode(0xa0));
    }
  });
});

/**
 * Design DESIGN-POLICY-CONSENT-RENDER D1~D3, Tester TESTER-POLICY-CONSENT-QA D1~D4 보정.
 * 줄바꿈 자리와 글 조각만 바꾸고 보이는 글자는 기본안 그대로다. 약관 제목은 기본안 뼈대 글 그대로.
 */
describe("가운뎃점 묶음, 주소 줄바꿈, 낭독 이름(Design D1~D3, Tester D1~D4)", () => {
  const NW = '<span style="white-space:nowrap">';
  const plain = (s: string | undefined) => (s ?? "").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ");
  const p = html(privacy.default);
  const t = html(terms.default);
  /** 서버 렌더(Next와 같은 renderToString)는 이어진 글 조각 사이에 <!-- -->를 끼운다. Chrome은 그때 빈칸만 든 조각을 낭독 이름에서 뺐다(Tester D1). */
  const ssr = (C: () => ReactElement) => renderToString(createElement(C));

  it("Tester D1 낭독 이름: '필수'와 칸 글 사이 빈칸이 같은 글 조각 안에 있다(서버 렌더 주석 없음)", async () => {
    const h = renderToString(await LoginPage({ searchParams: Promise.resolve({ mode: "signup" }) }));
    for (const f of CONSENT_FIELDS) expect(h).toContain(`<label for="${f.id}"><span class="ds-consent-req">필수</span> ${nowrapDots(f.label)}</label>`);
    expect(h).not.toMatch(/필수<\/span><!-- -->/);
  });

  it("Tester D4 약관 제목: Master 초안 v1.0.0 제목 그대로, 차례와 같다", () => {
    const heads = [...t.matchAll(/<h2 id="([a-z-]+)">([\s\S]*?)<\/h2>/g)].filter((m) => m[1] !== "terms-toc").map((m) => plain(m[2]));
    expect(heads).toEqual(["제1조 목적","제2조 시행과 변경","제3조 제공 서비스","제4조 가입과 계정 관리","제5조 이용자의 준수사항","제6조 콘텐츠와 지식재산권","제7조 외부 서비스","제8조 서비스의 변경·중단","제9조 이용 제한과 계정 종료","제10조 책임","제11조 문의와 준거 정보"]);
    const toc = [...t.matchAll(/<a href="#([a-z-]+)"><span>([\s\S]*?)<\/span><\/a>/g)].map((m) => plain(m[2]));
    expect(toc).toEqual(heads);
    for (const old of ["제2조 회원", "회원이 하지 않을 일", "이용 제한·탈퇴"]) expect(plain(t)).not.toContain(old);
  });

  it("320px 줄머리 막기(구조): 가운뎃점마다 앞 조각과 한 줄 안 바뀜 묶음, <wbr />는 쓰지 않는다", () => {
    expect(t).toContain(`<h2 id="changes">제8조 서비스의 ${NW}변경·</span>중단</h2>`);
    expect(t).toContain(`<a href="#changes"><span>제8조 서비스의 ${NW}변경·</span>중단</span></a>`);
    expect(t).toContain(`기본적인 ${NW}권리·</span>의무를 정합니다.</p>`);
    // 제1조 괄호 정의 제거(Master 684b4b71): 조사 '가' 줄머리 원인이 없어졌다(Design 묶음 C 권고 2)
    expect(t).toContain("<p>이 약관은 작심천일 사이트가 제공하는 프로젝트 정보");
    expect(t).not.toContain("(이하");
    expect(p).toContain(`접속 기록(IP ${NW}주소·</span>접속 시각`);
    expect(p).toContain(`${NW}가입·</span>변경 시각`);
    expect(p).toContain(`${NW}가입·</span>이용할 때 네트워크로`);
    for (const h of [p, t]) {
      const groups = [...h.matchAll(new RegExp(`${NW}([^<]*)</span>`, "g"))].map((m) => m[1] ?? "").filter((g) => g.includes("·"));
      const dots = (plain(h).match(/·/g) ?? []).length; // 띠 제목 "확정 전 초안"에는 점이 없다
      expect(groups).toHaveLength(dots);
      for (const g of groups) expect(g).toMatch(/^[^\s·]+·$/); // 점 하나, 바로 앞 글자와 붙어 있음
      expect(h).not.toMatch(/·(<\/span>)?<wbr/);
    }
  });

  it("Tester D3 낭독 이름: 약관 제목·차례는 한 글 조각(서버 렌더 주석 없음, 가운뎃점 뒤 빈칸 없음)", () => {
    const h = ssr(terms.default);
    const parts = [...h.matchAll(/<h2 id="[a-z-]+">([\s\S]*?)<\/h2>/g), ...h.matchAll(/<a href="#[a-z-]+"><span>([\s\S]*?)<\/span><\/a>/g)].map((m) => m[1]);
    expect(parts).toHaveLength(23); // 제목 11 + 차례 제목 1 + 차례 링크 11
    for (const x of parts) {
      expect(x).not.toContain("<!-- -->");
      expect(plain(x)).not.toContain("· ");
    }
  });

  it("Design D3: 누리집 주소 두 개는 점 뒤에서만 줄바꿈 자리, 조각은 끊기지 않게", () => {
    expect(p).toContain(`118, ${NW}privacy.</span><wbr/>${NW}kisa.</span><wbr/>${NW}or.</span><wbr/>${NW}kr</span>)`);
    expect(p).toContain(`1833-6972, ${NW}kopico.</span><wbr/>${NW}go.</span><wbr/>${NW}kr</span>)`);
  });

  it("보이는 글자는 기본안·Master 초안 문장 그대로, (임시)와 초안 띠 유지", () => {
    expect(plain(p)).toContain("자동으로 생기는 정보: 가입·변경 시각, 로그인 유지 쿠키, 접속 기록(IP 주소·접속 시각 등 서비스 운영 로그)"); // 점검표 §4-1
    expect(plain(p)).toContain("개인정보 침해 신고센터(국번 없이 118, privacy.kisa.or.kr), 개인정보 분쟁조정위원회(1833-6972, kopico.go.kr), 대검찰청(국번 없이 1301), 경찰청(국번 없이 182)에 상담하거나 신고할 수 있습니다.");
    expect(plain(t)).toContain("현재 사이트는 자체 결제나 거래를 제공하지 않습니다. 외부 후원·결제 서비스로 이동하는 경우 결제와 거래 내역은 해당 외부 서비스에서 처리하며, 사이트는 그 결제의 성공을 기록하거나 보증하지 않습니다.");
    expect(p.split('<span class="ds-temp-tag">(임시)</span>').length - 1).toBe(2); // 메일, 보호책임자, 저장 지역, 서버 함수 지역 확정으로 6에서 2
    expect(t.split('<span class="ds-temp-tag">(임시)</span>').length - 1).toBe(1); // 메일 확정, 승인 기준 줄 삭제로 3에서 1
    for (const h of [p, t]) expect(h).toContain(BANNER);
  });

  it("초안 띠: 짧은 문구(160px 낱말 폭), (임시)는 공개 전 다시 확인할 값이라고 설명한다", () => {
    const p = html(privacy.default);
    const t = html(terms.default);
    for (const h of [p, t]) {
      expect(h).toContain("<p>정식 공개 전 초안이라 내용이 바뀔 수 있습니다. (임시) 표시는 공개 전 다시 확인할 값입니다.</p>");
      expect(h).not.toContain("내부 검토용");
      expect(h).not.toContain("배포하지 않습니다");
      expect(h).not.toContain("실제 정보가 아닙니다");
    }
    // icn1 적용·READY 뒤: 서버 함수 서울은 (임시) 없이, 예전 값 iad1은 화면에 없다
    expect(p).not.toContain(`${POLICY_HOSTING}${TEMP}`);
    expect(p).not.toContain("iad1");
  });
});
