/**
 * Tester 반례(task_d5f67515eb82): Front 처리방침·약관 내부 시안과 가입 동의 칸 A안.
 * 기본안 문서 원문과 화면 글을 직접 맞춰 보고, 임시값마다 (임시)가 붙는지, 가입 양식 순서·레이블·필수를 확인한다.
 * 네트워크·Supabase·메일 없음. 서버 액션은 가짜.
 * Front 반영(task_4ec195688c77): Tester 도구 fadfd113의 13건을 옮겼다. 바꾼 점은 세 가지다.
 * - 기본안 문서는 저장소 밖 결과 폴더에 있어 BASELINE_MD로 받는다. 없으면 문서를 읽는 P1·P2·T1만 건너뛴다.
 * - 기록 함수(qlog)는 Tester 폴더에 쓰지 않게 비웠다.
 * - T1은 제목 차이를 기록만 하던 것을, 기본안 뼈대 제목과 같아야 통과하게 바꿨다(Tester D4). 제목 없는 줄은 "제N조"만.
 */
import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Viewer } from "@/lib/auth/viewer";

const viewer: { current: Viewer } = { current: { kind: "anonymous", reason: "not_signed_in" } };
vi.mock("@/lib/auth/viewer", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/viewer")>()), getViewer: async () => viewer.current }));
vi.mock("@/app/login/actions", () => ({ signInWithPassword: async () => {}, signUpWithPassword: async () => {}, requestPasswordReset: async () => {} }));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

const privacy = await import("@/app/privacy/page");
const terms = await import("@/app/terms/page");
const { default: LoginPage } = await import("@/app/login/page");
const { SiteFooter } = await import("@/components/site-footer");
const { POLICY_HOSTING, POLICY_STORAGE, POLICY_TEMP } = await import("@/components/policy-draft");

const BASELINE = process.env.BASELINE_MD;
const BASE_RAW = BASELINE ? readFileSync(BASELINE, "utf8").replace(/\r/g, "") : "";
/**
 * Front(Master msg_5033d15ca676): 주인님 12-02 자동 가입 결정으로 DESIGN-PRIVACY-LEGAL-CHECKLIST-20261202 §4-1 "바꿀 문장"을 반영했다.
 * 기본안 원문에 그 바꿈을 먼저 적용한 뒤 화면과 대조한다. 바꿀 원문이 기본안에 정확히 한 번 있어야 한다(기본안이 바뀌면 여기서 걸린다).
 */
const DECIDED: readonly (readonly [from: string, to: string])[] = [
  ["회원 가입과 본인 확인(인증 메일), 운영자 승인, 로그인 유지", "회원 가입과 본인 확인(인증 메일), 로그인 유지"],
  ["가입·승인·변경 시각, 승인 상태, ", "가입·변경 시각, "],
  // 탈퇴·삭제(Master msg_66b747ff9ba4): 미구현 자동 삭제 약속을 빼고 수동 삭제로. 확인 전 자리는 화면에서 (확인 필요)를 붙인다.
  ["다만 인증을 30일 안에 마치지 않았거나 승인이 거절된 가입은 그때 지웁니다. 마지막 로그인 뒤 2년이 지나면 30일 전에 알리고 지웁니다. 법령이 보관을 요구하는 경우에는 그 기간만 따로 보관합니다.", "탈퇴는 아래 연락처로 메일을 보내 요청하면 운영자가 직접 지웁니다. 일반 회원은 계정, 회원 정보, 역할, 접속 IP가 담긴 접속 세션이 함께 지워집니다. 이미 발급된 로그인 정보는 만료될 때까지 쓸 수 있습니다. 관리자 계정은 운영 작업 기록과 연결돼 있으면 그 기록을 정리하기 전까지 삭제가 제한될 수 있습니다. 데이터베이스 안에 남을 수 있는 계정 이용 기록이 탈퇴 뒤에도 남는지와 법령에 따라 따로 보관할 정보는 아직 확인하지 않았습니다."],
  // 운영 사실(Master msg_6986e3738c8c, Backend BE-POLICY-OPS-FACTS-20261202): 파기 방법, 백업 없음, 물리 파기 방식 (확인 필요)
  [" 전자 파일은 복구할 수 없는 방법으로 지웁니다.", " 전자 파일은 데이터베이스에서 삭제하고, 종이 문서는 만들지 않습니다. 지금은 데이터베이스 자동 백업을 쓰지 않습니다. 백업을 도입하면 보관 기간과 지역을 이 방침에 적습니다. 서비스 제공사 저장 장치의 물리적 파기 방식은 아직 확인하지 않았습니다."],
  ["가입 조건(만 14세 이상, 인증 메일, 운영자 승인)", "가입 조건(만 14세 이상, 인증 메일)"],
  // 받는 정보는 이메일만(주인님 12-02, DESIGN-PRIVACY-LEGAL-CHECKLIST 4-2, Master msg_e74d4b9a8347): 표시 이름(닉네임) 항목 줄과 권리 끝 문장을 뺀다.
  ["> - 선택: 표시 이름(닉네임)\n", ""],
  [" 표시 이름은 로그인 뒤 직접 바꿀 수 있습니다.", ""],
  // 서버 함수 서울(icn1) 적용·READY 뒤(Master msg_e74d4b9a8347): 서울 처리 사실을 더하고, 국외로 옮겨질 수 있다는 말은 남긴다.
  // Master msg_1228e49162e0: 확인 범위(주 데이터베이스 저장, 서버 함수 실행)로 좁히고 국외 이전 세부는 (확인 필요).
  ["두 서비스 모두 국외 사업자라 이용 과정에서 개인정보가 국외로 옮겨질 수 있습니다.", "두 서비스 모두 국외 사업자입니다. 이 사이트의 회원 정보는 서울 지역에 저장하고, 사이트 서버도 서울 지역에서 실행합니다. 이와 별도로 제공사의 처리 조건에 따라 시스템 로그 등은 다른 나라에서 처리될 수 있고, Vercel의 주요 처리 시설은 미국에 있습니다. 그래서 이용 과정에서 개인정보가 국외로 옮겨질 수 있습니다. Supabase의 계약 법인, 로그가 저장되는 나라, Vercel 백업의 보관 위치와 기간, Vercel 처리 조건이 지금 요금제에 적용되는지는 아직 확인하지 않았습니다."],
  // 처리 기한은 확정하지 않는다(Master msg_6986e3738c8c).
  [" 아래 연락처로 메일을 보내면 10일 안에 처리합니다.", " 아래 연락처로 메일을 보내면 처리합니다. 처리 기한은 아직 확정하지 않았습니다."],
];
const BASE = DECIDED.reduce((s, [from, to]) => s.split(from).join(to), BASE_RAW);
const render = (C: () => ReactElement) => renderToStaticMarkup(createElement(C));
/** 화면에 보이는 글: 태그·wbr 제거, nbsp는 빈칸, &quot; 풀기, 빈칸 하나로 */
const text = (h: string | undefined) =>
  (h ?? "").replace(/<wbr\/?>/g, "").replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\u00a0|&nbsp;/g, " ").replace(/\s+/g, " ");
const qlog = (...a: unknown[]) => void a;
/** Front: 줄바꿈 묶음 span은 글 속 요소라 빈칸 없이 걷어 낸다(text()는 태그마다 빈칸을 넣는다) */
const inline = (h: string | undefined) => text((h ?? "").replace(/<\/?span[^>]*>/g, ""));
const squash = (s: string) => s.replace(/\s+/g, "");
const TAG = '<span class="ds-temp-tag">(임시)</span>';
const login = async (p: Record<string, string>) => renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve(p) }));

describe("Tester: 처리방침 = 기본안 §2 원문", () => {
  const h = render(privacy.default);
  const shown = squash(text(h));

  it.skipIf(!BASELINE)("P0 자동 가입 바꿈 원문이 기본안에 각각 한 번씩 있고, 화면에는 승인 단계 문구가 없다", () => {
    for (const [from] of DECIDED) expect([from, BASE_RAW.split(from).length - 1]).toEqual([from, 1]);
    // 12-03 Master 초안: 일반 회원은 이메일 확인 뒤 활성화, 승인은 관리자 권한에만("가입·인증·승인 상태"는 관리자 포함 개인정보 처리 범위 표현)
    for (const s of ["운영자 승인", "승인 대기", "승인이 거절된", "승인 기준"]) expect([s, text(h + render(terms.default)).includes(s)]).toEqual([s, false]);
    expect(text(render(terms.default))).toContain("새 일반 회원은 이메일 확인을 마치면 활성화됩니다.");
  });

  it("P0b 미구현 자동 삭제 약속이 없고, 탈퇴는 메일 문의 뒤 운영자 수동 삭제, 탈퇴·파기 확인 전 자리에 (확인 필요)", () => {
    const both = text(h + render(terms.default));
    for (const s of ["30일 안에", "2년", "30일 전에", "복구할 수 없는", "그 기간만 따로 보관합니다"]) expect([s, both.includes(s)]).toEqual([s, false]);
    expect(inline(h)).toContain("탈퇴는 아래 연락처로 메일을 보내 요청하면 운영자가 직접 지웁니다.");
    expect(h.split('<span class="ds-temp-tag">(확인 필요)</span>').length - 1).toBe(4); // 탈퇴 범위, 파기 방식, 로그 저장 나라, 처리 기한(운영 사실 반영 뒤)
    expect(h).toMatch(/아직 확인하지 않았습니다\.\s*\u00a0<span class="ds-temp-tag">\(확인 필요\)<\/span>/);
    expect(inline(render(terms.default))).toContain("이용자가 계정 탈퇴를 요청하려면 icando8988@gmail.com으로 문의할 수 있으며, 현재 운영자가 직접 처리합니다."); // Master 초안 제9조
  });

  it.skipIf(!BASELINE)("P1 기본안 §2 인용 본문 문장마다 화면에 그대로 있다(확인 필요 자리만 예외)", () => {
    const sec = BASE.slice(BASE.indexOf("## 2. 개인정보 처리방침 기본안"), BASE.indexOf("## 3."));
    const lines = sec.split("\n").filter((l) => l.startsWith("> ")).map((l) => l.slice(2).replace(/\*\*/g, "").replace(/^- /, "").trim());
    const body = lines.filter((l) => l && !l.startsWith("|") && !/^\d+\. /.test(l) && !l.includes("기본안)"));
    const missing: string[] = [];
    const skipped: string[] = [];
    for (const l of body) {
      if (l.includes("확인 필요")) { skipped.push(l); continue; }
      if (!shown.includes(squash(l))) missing.push(l);
    }
    qlog("P1 대조", body.length, "줄, 확인 필요로 건너뜀", skipped.length, JSON.stringify(skipped));
    expect(missing).toEqual([]);
    expect(body.length).toBeGreaterThan(15);
  });

  it.skipIf(!BASELINE)("P2 13개 제목이 기본안 굵은 제목과 같은 순서·글자", () => {
    const want = [...BASE.matchAll(/^> \*\*(\d+\. [^*]+)\*\*$/gm)].map((m) => m[1]);
    const got = [...h.matchAll(/<h2 id="[a-z0-9-]+">([\s\S]*?)<\/h2>/g)].map((m) => text(m[1]).trim()).filter((t) => /^\d+\. /.test(t));
    expect(want.length).toBe(13);
    expect(got).toEqual(want);
  });

  it("P3 위탁 표: 기본안 칸 값이 카드에 있고, 확인 필요 칸은 임시값+(임시)", () => {
    for (const v of ["회원 인증, 회원 정보 저장", "처리 항목 전부", "가입·이용할 때 네트워크로", "회원 탈퇴 또는 위탁 계약 종료 때까지", "사이트 운영, 접속 기록", "접속 기록, 쿠키", "사이트에 접속할 때 네트워크로"])
      expect([v, [...h.matchAll(/<dd>([\s\S]*?)<\/dd>/g)].some((m) => inline(m[1]).trim() === v)]).toEqual([v, true]); // Front: 줄바꿈 묶음 span이 있어 보이는 글로 비교
    // 운영 지역(Master msg_57fd9c26f9e7): Supabase 서울은 대시보드 확인 값이라 (임시) 없음, 로그 보관 기간은 (확인 필요)
    expect(h).toContain(`<dd>${POLICY_STORAGE}</dd>`);
    // 로그 보관 기간은 로그 종류와 지금 요금제 기준(Backend BE-POLICY-OPS-FACTS-20261202 §1). 인증 감사 로그 화면과 DB 안 표를 구분한다.
    expect(h).toContain("<dt>접속 기록 보관</dt><dd>서비스 접속과 데이터베이스 처리 기록 1일, 계정 이용 기록(가입, 로그인, 로그아웃, 비밀번호 변경, 계정 삭제 등) 24시간. 지금 쓰는 무료 요금제 기준</dd>");
    expect(h).toContain("<dd>사이트 실행 기록 1시간. 지금 쓰는 무료 요금제 기준</dd>");
    expect(h).not.toContain("서비스 운영 로그 보관 기간");
    // 서버 함수 서울(icn1)은 적용·READY 확인 뒤 확정 값이라 (임시) 없음(Master msg_e74d4b9a8347)
    expect(h).toContain(`<dd>${POLICY_HOSTING}</dd>`);
  });

  it("P4 임시값은 나오는 곳마다 (임시)가 붙는다, (임시) 개수 = 2(메일, 보호책임자, 저장 지역, 서버 함수 지역 확정)", () => {
    const tags = h.split(TAG).length - 1;
    expect(tags).toBe(2);
    expect(text(h)).toContain("보호책임자: 원민철");
    expect(text(h)).not.toContain("원민철 (임시)");
    for (const v of [POLICY_TEMP.effectiveDate]) {
      const all = h.split(v).length - 1;
      const tagged = (h.match(new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(</span>)?\u00a0" + TAG.replace(/[()]/g, "\\$&"), "g")) || []).length;
      expect([v, all, tagged]).toEqual([v, all, all]);
    }
    // Front task_54697aee78a2: 공식 문의 메일은 확정 값이라 (임시)가 붙지 않고, 예시 주소는 없다
    const mail = text(h).split("icando8988@gmail.com").length - 1;
    const mailTagged = text(h).split("icando8988@gmail.com (임시)").length - 1;
    expect([mail, mailTagged]).toEqual([1, 0]);
    expect(h).not.toContain("example.com");
    // 기본안의 '확인 필요' 칸은 값으로 채웠다. 남는 '확인 필요'는 (확인 필요) 표시 세 곳뿐이다(탈퇴·파기 P0b, 로그 보관 기간 P3)
    expect(h.split("확인 필요").length - 1).toBe(h.split('<span class="ds-temp-tag">(확인 필요)</span>').length - 1);
    expect(h.split("확인 필요").length - 1).toBe(4);
    expect(h).not.toContain("mailto:");
  });

  it("P5 띠가 본문 첫 문장과 차례보다 앞, role=note, 검색 비노출", () => {
    const b = h.indexOf('class="ds-draft-banner" role="note"');
    expect(b).toBeGreaterThan(-1);
    expect(b).toBeLessThan(h.indexOf("작심천일(이하"));
    expect(b).toBeLessThan(h.indexOf('id="privacy-toc"'));
    expect(text(h)).toContain("확정 전 초안");
    expect(text(h)).not.toContain("공개 금지");
    expect(privacy.metadata.robots).toEqual({ index: false, follow: false });
  });
});

describe("Tester: 약관 = 기본안 §1 뼈대", () => {
  const h = render(terms.default);
  // 12-03: 뼈대 8줄 대조 → Master 이용약관 초안 v1.0.0(TERMS-INTERNAL-DRAFT-20261203-CC-MASTER-01, 6f759adc) 제목 대조(Master msg_5f1ea1d82bd9)
  it("T1 Master 초안 11개 조 제목, 뼈대 '담을 내용'은 없다", () => {
    const heads = [...h.matchAll(/<h2 id="[a-z-]+">([\s\S]*?)<\/h2>/g)].map((m) => inline(m[1]).trim()).filter((t) => t !== "차례");
    expect(heads).toEqual(["제1조 목적","제2조 시행과 변경","제3조 제공 서비스","제4조 가입과 계정 관리","제5조 이용자의 준수사항","제6조 콘텐츠와 지식재산권","제7조 외부 서비스","제8조 서비스의 변경·중단","제9조 이용 제한과 계정 종료","제10조 책임","제11조 문의와 준거 정보"]);
    expect(h).not.toContain("담을 내용");
  });
  it.skip("T1(예전) 뼈대 8줄 대조: Master 초안으로 대체", () => {
    const sk = BASE.slice(BASE.indexOf("### 이용약관 기본안(뼈대)"), BASE.indexOf("## 2."));
    const items = [...sk.matchAll(/^(\d)\. (.+)$/gm)].map((m) => m[2] ?? "");
    expect(items.length).toBe(8);
    const scopes = [...h.matchAll(/<strong>담을 내용:<\/strong> ([\s\S]*?)<\/p>/g)].map((m) => inline(m[1]).trim()); // Front: 줄바꿈 묶음 span이 있어 보이는 글로 비교
    const titles = [...h.matchAll(/<h2 id="[a-z-]+">제(\d)조([\s\S]*?)<\/h2>/g)].map((m) => inline(m[2]).trim() || null);
    expect(titles).toHaveLength(8);
    const diff: string[] = [];
    items.forEach((it, i) => {
      const k = it.indexOf(": ");
      const [bt, bs] = k > -1 ? [it.slice(0, k), it.slice(k + 2)] : [null, it];
      expect([i + 1, scopes[i]]).toEqual([i + 1, bs]);
      if (bt !== titles[i]) diff.push(`${i + 1}조 기본안 ${bt ?? "(제목 없음)"} / 화면 ${titles[i]}`);
    });
    qlog("T1 제목 차이", JSON.stringify(diff));
    expect(diff).toEqual([]);
  });
  it("T2 임시값은 시행일 한 곳만 (임시)(탈퇴 문의 메일 확정, 승인 기준 줄 없음), 조항 문장 없음과 내부 작성 단계 안내, 검색 비노출", () => {
    expect(h.split(TAG).length - 1).toBe(1);
    expect(text(h)).toContain("이용자가 계정 탈퇴를 요청하려면 icando8988@gmail.com으로 문의할 수 있으며, 현재 운영자가 직접 처리합니다.");
    expect(text(h)).not.toContain("icando8988@gmail.com (임시)");
    expect(text(h)).not.toContain("승인 기준");
    expect(text(h)).not.toContain("조항 문장은 아직 없습니다");
    expect(text(h)).not.toContain("내부 작성 단계");
    expect(text(h)).not.toContain("법률 검토");
    expect(terms.metadata.robots).toEqual({ index: false, follow: false });
  });
});

describe("Tester: 꼬리말", () => {
  const h = render(SiteFooter);
  // 가입 공개·정책 공개 단계 꼬리말(Design DESIGN-FOOTER-SIGNUP-OPEN-COPY-20261203). 이 변경은 정책 공개 배포에서만 들어간다.
  it("F1 정책 공개 단계: 꼬리말이 약관과 처리방침으로 링크하고, 내부 시안 표시와 '확정 후 안내' 문장은 없다", () => {
    for (const href of ['href="/terms"', 'href="/privacy"']) expect(h).toContain(href);
    expect(h).not.toContain("(내부 시안)");
    expect(text(h)).not.toContain("확정 후 안내합니다");
    // 12-10 밤 한 줄 꼬리말: 환불·거래 안내 문장은 뺐다(DESIGN-SITE-FOOTER-ONELINE-20261210 R2)
    expect(text(h)).not.toContain("지금은 거래와 결제를 제공하지 않습니다.");
  });
});

describe("Tester: 가입 양식 동의 칸", () => {
  it("C1 가입 화면: 입력 순서 이메일, 비번, 비번 확인, 14세, 약관, 개인정보, 그 뒤 가입 단추", async () => {
    viewer.current = { kind: "anonymous", reason: "not_signed_in" };
    const h = await login({ mode: "signup" });
    const form = h.slice(h.indexOf("<form"), h.indexOf("</form>"));
    const seq = [...form.matchAll(/<(input|button)\b[^>]*>/g)].map((m) => {
      const t = m[0];
      if (t.startsWith("<button")) return `button:${/type="([^"]+)"/.exec(t)?.[1]}`;
      return `${/type="([^"]+)"/.exec(t)?.[1]}:${/name="([^"]+)"/.exec(t)?.[1]}`;
    }).filter((s) => !s.startsWith("hidden"));
    qlog("C1 순서", JSON.stringify(seq));
    const named = seq.filter((s) => !s.startsWith("button:button"));
    expect(named.slice(-4)).toEqual(["checkbox:consentAge", "checkbox:consentTerms", "checkbox:consentPrivacy", "button:submit"]);
    expect(named.indexOf("password:passwordConfirm")).toBeLessThan(named.indexOf("checkbox:consentAge"));
  });

  it("C2 칸마다 required·id·label for 연결, 레이블 글 '필수 …', 모두 동의 없음, 미리 체크 없음", async () => {
    const h = await login({ mode: "signup" });
    const want = [["signup-consent-age", "consentAge", "필수 만 14세 이상입니다"], ["signup-consent-terms", "consentTerms", "필수 이용약관에 동의합니다"], ["signup-consent-privacy", "consentPrivacy", "필수 개인정보 수집·이용에 동의합니다"]];
    for (const [id, name, label] of want) {
      const tag = [...h.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`id="${id}"`)) ?? "";
      expect([id, tag.includes('type="checkbox"'), tag.includes(`name="${name}"`), tag.includes('required=""'), tag.includes('value="yes"')]).toEqual([id, true, true, true, true]);
      const lb = new RegExp(`<label for="${id}">([\\s\\S]*?)</label>`).exec(h);
      // Front 가운뎃점 묶음(Dots): 글 속 nowrap span은 빈칸 없이 걷어 내고 낭독 글자를 비교한다
      expect([id, lb ? text((lb[1] ?? "").replace(/<span style="white-space:nowrap">([^<]*)<\/span>/g, "$1")).trim() : null]).toEqual([id, label]);
    }
    expect(h.match(/type="checkbox"/g)?.length).toBe(3);
    expect(h).not.toMatch(/checked/);
    expect(h).not.toContain("모두 동의");
    expect(h).toMatch(/<fieldset class="ds-consent" aria-describedby="signup-consent-note"><legend>가입 확인과 동의<\/legend>/);
  });

  it("C3 보기 링크 2개: 새 창, noopener, 숨은 '(새 창에서 열림)', 칸 레이블 밖", async () => {
    const h = await login({ mode: "signup" });
    const attr = (t: string | undefined, a: string) => new RegExp(`${a}="([^"]*)"`).exec(t ?? "")?.[1];
    const views = [...h.matchAll(/<a\b([^>]*class="ds-consent-view"[^>]*)>([\s\S]*?)<\/a>/g)].map((m) => [attr(m[1], "href"), attr(m[1], "target"), attr(m[1], "rel"), text(m[2]).trim()]);
    expect(views).toEqual([["/terms", "_blank", "noopener", "약관 보기 (새 창에서 열림)"], ["/privacy", "_blank", "noopener", "처리방침 보기 (새 창에서 열림)"]]);
    for (const l of [...h.matchAll(/<label for="signup-consent-[a-z]+">([\s\S]*?)<\/label>/g)]) expect(l[1]).not.toContain("<a ");
  });

  it("C4 로그인·비밀번호 찾기·인증 미설정·로그인됨 화면에는 동의 칸 없음", async () => {
    viewer.current = { kind: "anonymous", reason: "not_signed_in" };
    for (const p of [{}, { mode: "login" }, { mode: "reset" }] as Record<string, string>[]) expect([p, (await login(p)).includes("ds-consent")]).toEqual([p, false]);
    viewer.current = { kind: "anonymous", reason: "auth_not_configured" } as Viewer;
    expect((await login({ mode: "signup" })).includes("ds-consent")).toBe(false);
    viewer.current = { kind: "anonymous", reason: "not_signed_in" };
  });

  // Front 결합 후보(BE-SIGNUP-CONSENT-GUARD 1e46c144와 한 묶음): 원래 C5는 "서버가 동의 값을 읽지 않는다"(미연결 사실)를 고정했다.
  // 서버 검사를 붙였으므로 반대로, 가입 처리가 동의 판정을 거친다는 것을 고정한다.
  // Tester 강화(TESTER-SIGNUP-CONSENT-C5-HARDEN): 판정 위치를 signUpWithPassword 안, client 생성 전·가입 요청 전으로 묶고,
  // 찾는 글이 없으면 통과하지 않게 한다(검사를 client 뒤나 비밀번호 찾기로 옮기면 실패).
  // Tester r2(TESTER-SIGNUP-CONSENT-C5-R2, BE-SIGNUP-CONSENT-RECORD 반영): 가입 요청은 정해진 동의 표시를 일부러 싣는다.
  // 그래서 "동의 글자가 없어야 한다" 대신, 실리는 값이 인자 없는 signupConsentMetadata() 하나뿐이고 양식 값을 읽지 않는다는 것을 고정한다.
  // 서버 가입 처리(src/app/login/actions.ts)는 Backend 묶음 C 서버 판에서 합쳐 skip을 풀었다.
  // Backend R3(묶음 C, Claude-IT12master msg_23ab2a70acc2): 고정 표시값을 믿으면 직접 가입으로 우회되므로, 판정 뒤 서버가 일회용 근거를 발급해
  // 그 근거 하나만 싣는다. 고정하는 뜻은 그대로: 판정이 client 생성·발급·가입 요청보다 먼저, 실리는 값은 양식 값이 아닌 서버 값 하나.
  it("C5 가입 처리는 client 생성과 가입 요청 전에 동의 판정을 거치고, 가입 요청에는 양식 값이 아닌 서버 발급 근거만 싣는다", async () => {
    const src = readFileSync("src/app/login/actions.ts", "utf8");
    const imp = src.match(/^import \{([^}]*)\} from "\.\/signup-consent-guard";$/m);
    expect((imp?.[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean).sort()).toEqual(["hasRequiredSignupConsents"]);
    const tokImp = src.match(/^import \{([^}]*)\} from "\.\/signup-consent-token";$/m);
    expect((tokImp?.[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean).sort()).toEqual(["issueSignupConsentToken", "signupConsentMetadata"]);
    const fn = src.indexOf("export async function signUpWithPassword");
    expect(fn).toBeGreaterThan(-1);
    const next = src.indexOf("export async function", fn + 1);
    const body = src.slice(fn, next === -1 ? undefined : next);
    const guard = body.search(/\n\s*if \(!hasRequiredSignupConsents\(formData\)\) redirect\(loginUrl\("consent_required", returnTo, "signup"\)\);/);
    const client = body.indexOf("createSupabaseServerClient(");
    const issue = body.indexOf("issueSignupConsentToken(service, email)");
    const call = body.indexOf("auth.signUp(");
    expect({ guard: guard > -1, client: client > guard, issue: issue > client, call: call > issue }).toEqual({ guard: true, client: true, issue: true, call: true });
    const end = body.indexOf("});", call);
    expect(end).toBeGreaterThan(call);
    // 주석을 빼고 본다(설명 주석의 문서 이름 글자 때문에 틀리게 걸리지 않게)
    const callCode = body.slice(call, end).replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(callCode).not.toMatch(/formData|Object\.fromEntries|\.\.\./);
    expect(callCode.match(/\bdata\s*:/g)?.length).toBe(1);
    expect(callCode).toMatch(/\bdata\s*:\s*signupConsentMetadata\(consentToken\)\s*[,}]/);
    // 판정·발급·메타데이터는 가입 처리에서 한 번씩만 부른다(다른 처리로 옮겨 가거나 겹치지 않음)
    expect(src.match(/hasRequiredSignupConsents\(formData\)/g)?.length).toBe(1);
    expect(src.match(/issueSignupConsentToken\(/g)?.length).toBe(1);
    expect(src.match(/signupConsentMetadata\(/g)?.length).toBe(1);
    // 근거는 발급 결과 하나에서만 온다(양식 값을 받아 그대로 넘기는 길이 없음)
    expect(body).toMatch(/const consentToken = await issueSignupConsentToken\(service, email\);/);
    const tokSrc = readFileSync("src/app/login/signup-consent-token.ts", "utf8");
    expect(tokSrc).not.toMatch(/formData|getAll|\.get\(/);
    const g = await import("@/app/login/signup-consent-token");
    expect(g.signupConsentMetadata("t".repeat(43))).toEqual({ signup_consent_token: "t".repeat(43) });
  });
});
