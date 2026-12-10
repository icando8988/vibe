/**
 * HOME-08 관리자 직접 입력·승인 화면(F2 후보) 시험. 계약 BE-HOME08-ADMIN-MANUAL-CONTRACT-20261202 §4·§5·§7·§10·§11 F2,
 * B1 training_admin_overview 반환 모양(BE-HOME08-B1-ADMIN-MANUAL-STORAGE-20261202 diff 66e67cbf).
 * 합성 조회 값만 쓴다(실제 계정·DB 아님).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TrainingAdminView } from "@/app/admin/training/_view/training-admin-view";
import {
  kstDateText, metersToKm, metersToKmInput, type TrainingAdminActions, type TrainingAdminContent, type TrainingAdminOverview, type TrainingFormState,
} from "@/app/admin/training/_view/labels";

const DIGEST_B = "b1".repeat(32);
const content = (over: Partial<TrainingAdminContent> = {}): TrainingAdminContent => ({
  trainingStartDate: "2026-12-01", totalMeters: 12_441_000,
  today: { date: "2027-01-14", kind: "distance", meters: 38_500 }, updatedAt: "2027-01-14T10:00:00.000Z", source: "admin_manual",
  ...over,
});
const base: TrainingAdminOverview = {
  today: "2027-01-15",
  settings: { trainingStartDate: "2026-12-01", activeSource: "admin_manual", version: 3 },
  approved: { id: "11111111-1111-4111-8111-111111111111", approvedAt: "2027-01-14T11:00:00.000Z", content: content() },
  pending: {
    id: "22222222-2222-4222-8222-222222222222", digest: DIGEST_B, createdFrom: "manual_entry", blockedReason: null,
    content: content({ totalMeters: 12_480_000, today: null, updatedAt: "2027-01-14T15:30:00.000Z" }),
  },
  entries: [
    { date: "2027-01-14", seq: 6, action: "set", kind: "distance", meters: 38_549 },
    { date: "2027-01-13", seq: 4, action: "set", kind: "rest", meters: null },
    { date: "2027-01-12", seq: 3, action: "clear", kind: null, meters: null },
  ],
  events: [{ type: "entry_set", at: "2027-01-14T15:30:00.000Z", byMe: true, reason: null, date: "2027-01-14" }],
};
const noop = async (prev: TrainingFormState) => prev;
const ALL: TrainingAdminActions = { setEntry: noop, clearEntry: noop, setStartDate: noop, approve: noop, reject: noop, withdraw: noop, republish: noop };
const render = (o: Partial<TrainingAdminOverview> = {}, actions: TrainingAdminActions = ALL, notice: string | null = null) =>
  renderToStaticMarkup(createElement(TrainingAdminView, { overview: { ...base, ...o }, actions, notice }));
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
/** 표시 글이나 요소 id로 그 양식 하나를 잘라 낸다(ActionForm은 제출 이벤트로 보내므로 action 속성이 없다) */
const formWith = (h: string, marker: string) => {
  const f = (h.match(/<form[\s\S]*?<\/form>/g) ?? []).find((x) => x.includes(marker));
  if (!f) throw new Error(`양식 없음: ${marker}`);
  return f;
};
const requiredReason = (form: string) => /<textarea[^>]*name="reason"[^>]*required/.test(form);

describe("값 표시", () => {
  it("거리는 부동소수 없이 km 글로, 날짜는 KST", () => {
    expect([38_500, 400_000, 38_549, 1, 12_480_000, 0].map(metersToKm)).toEqual(["38.5", "400", "38.549", "0.001", "12,480", "0"]);
    expect(metersToKmInput(12_480_500)).toBe("12480.5");
    expect(metersToKm(1.5)).toBe("");
    expect(kstDateText("2027-01-14T15:30:00.000Z")).toBe("2027. 1. 15."); // UTC로는 1/14
    expect(kstDateText("2027-01-14T14:59:59.000Z")).toBe("2027. 1. 14.");
  });
});

describe("공개 상태와 승인", () => {
  it("현재 공개와 승인 대기를 나란히, 바뀐 칸은 글로 표시", () => {
    const t = text(render());
    expect(t).toContain("현재 공개본 승인일: 2027. 1. 14.");
    expect(t).toContain("현재 공개: 12,441km");
    expect(t).toContain("승인 대기: 12,480km (바뀜)");
    expect(t).toContain("승인 대기: 입력 없음(홈에는 확인 중) (바뀜)");
    expect(t).toContain("승인 대기: 2027. 1. 15. (바뀜)"); // 갱신 날짜는 KST
    expect(t).toMatch(/승인 대기: 2026\. 12\. 1\. (?!\(바뀜\))/); // 시작일은 같다
  });

  it("승인 양식은 보이는 승인 대기 값의 id와 digest를 그대로 보낸다", () => {
    const f = formWith(render(), "승인하고 홈에 반영");
    expect(f).toContain('name="snapshotId" value="22222222-2222-4222-8222-222222222222"');
    expect(f).toContain(`name="digest" value="${DIGEST_B}"`);
    expect(f).toMatch(/<input(?=[^>]*name="confirmApprove")(?=[^>]*value="on")(?=[^>]*required)[^>]*>/); // B2 §4.3
    expect(requiredReason(f)).toBe(false);
  });

  it("승인 불가 값(blockedReason)은 승인 버튼 잠금과 글 안내, 반려는 가능", () => {
    const h = render({ pending: { ...base.pending!, blockedReason: "conflict" } });
    expect(formWith(h, "승인하고 홈에 반영")).toMatch(/<button[^>]*disabled[^>]*>승인하고 홈에 반영/);
    expect(text(h)).toContain("승인할 수 없습니다");
    expect(formWith(h, ">반려</button>")).not.toMatch(/<button[^>]*disabled/);
  });

  it("사유 필수: 반려, 공개 중단(§5)", () => {
    expect(requiredReason(formWith(render(), ">반려</button>"))).toBe(true);
    const w = formWith(render(), "공개 중단</button>");
    expect(requiredReason(w)).toBe(true);
    expect(text(w)).toContain("기록은 지우지 않고 보관합니다"); // Q5
    expect(w).toMatch(/<input(?=[^>]*name="confirmWithdraw")(?=[^>]*value="on")(?=[^>]*required)[^>]*>/); // B2 §4.3
  });

  it("승인본·승인 대기 없음: 카드 숨김 안내, 승인·공개 중단 양식 없음, 다시 만들기만", () => {
    const h = render({ approved: null, pending: null });
    expect(text(h)).toContain("홈에 훈련 카드가 나오지 않습니다");
    expect(h).not.toContain("승인하고 홈에 반영");
    expect(h).not.toContain("공개 중단</button>");
    expect(h).toContain("승인 대기 값 만들기");
  });

  it("공개 중단 뒤(승인본 없음, 승인 대기 있음): 현재 공개는 '없음(카드 숨김)'", () => {
    expect(text(render({ approved: null }))).toContain("현재 공개: 없음(카드 숨김)");
  });
});

describe("입력", () => {
  it("오늘 기록 없음: 입력 카드 머리 글 딱지 + 홈은 '확인 중', 쉬는 날로 바뀌지 않음(Q4)", () => {
    const h = render();
    expect(h).toMatch(/ds-pp-badge--warn">오늘\(2027\. 1\. 15\.\) 미입력</);
    expect(text(h)).toContain("쉬는 날로 바뀌지 않습니다");
    const withToday = render({ entries: [{ date: "2027-01-15", seq: 7, action: "set", kind: "rest", meters: null }, ...base.entries] });
    expect(withToday).toContain('ds-pp-badge--ok">오늘 입력함</span>');
    expect(text(withToday)).not.toContain("미입력");
    expect(text(withToday)).not.toContain("쉬는 날로 바뀌지 않습니다");
    // 오늘을 지웠으면 다시 '미입력'
    expect(text(render({ entries: [{ date: "2027-01-15", seq: 7, action: "clear", kind: null, meters: null }] }))).toContain("오늘(2027. 1. 15.) 미입력");
  });

  it("새 입력: 미래 날짜 막음(max=오늘), 시작일 이전 막음(min), 기록 번호 비움, 사유 선택", () => {
    const f = formWith(render(), 'id="train-new-date"');
    expect(f).toMatch(/type="date"[^>]*max="2027-01-15"[^>]*min="2026-12-01"/);
    expect(f).toContain('name="expectedSeq" value=""');
    expect(f).toContain('inputMode="decimal"');
    expect(requiredReason(f)).toBe(false);
    expect(formWith(render({ settings: { ...base.settings, trainingStartDate: null } }), 'id="train-new-date"')).not.toContain("min=");
  });

  it("고치기·지우기는 그날 seq를 보내고, 지우기는 사유 필수, 고치기 사유는 DB 판정 안내", () => {
    const h = render();
    const edit = formWith(h, 'id="train-entry-2027-01-14-km"');
    expect(edit).toContain('name="expectedSeq" value="6"');
    expect(edit).toContain('value="38.549"');
    expect(requiredReason(edit)).toBe(false);
    expect(text(edit)).toContain("사유 (홈에 반영된 날짜면 필수)"); // B2 조회 값에 반영 번호가 없어 DB가 판정(reason_required)
    const rest = formWith(h, 'id="train-entry-2027-01-13-km"');
    expect(rest).toContain('name="expectedSeq" value="4"');
    expect(rest).toMatch(/checked="" value="rest"/);
    const clear = formWith(h, 'id="train-entry-2027-01-14-clear-reason"');
    expect(clear).toContain('name="expectedSeq" value="6"');
    expect(requiredReason(clear)).toBe(true);
    expect(text(h)).toContain("2027. 1. 13. 쉬는 날");
    expect(text(h)).toContain("2027. 1. 14. 38.549km");
  });

  it("지운 날짜: '지움'으로 보이고, 그 줄 seq로 다시 입력(새 입력 양식은 entry_changed가 나므로), 지우기 양식은 없음", () => {
    const h = render();
    expect(text(h)).toContain("2027. 1. 12. 지움(합계에서 빠짐)");
    const again = formWith(h, 'id="train-entry-2027-01-12-km"');
    expect(again).toContain('name="expectedSeq" value="3"');
    expect(again).toContain(">다시 입력</button>");
    expect(requiredReason(again)).toBe(false);
    expect(h).not.toContain('id="train-entry-2027-01-12-clear-reason"');
  });

  it("시작일: startDate(빈 값 = 미정), version, 사유 칸. 미래 날짜 막음", () => {
    const f = formWith(render(), 'id="train-start-date"');
    expect(f).toContain('name="expectedVersion" value="3"');
    expect(f).toMatch(/id="train-start-date"[^>]*max="2027-01-15"/);
    expect(f).toMatch(/name="startDate"/);
    expect(f).not.toContain('name="tbd"');
    expect(text(f)).toContain("날짜를 비워 두고 저장하세요(미정)");
    expect(f).toContain('name="reason"');
  });
});

describe("연결 전과 안내", () => {
  it("서버 동작이 없으면 모든 양식 묶음 잠금과 글 안내, 연결되면 잠금 없음", () => {
    const h = render({}, {});
    const forms = h.match(/<form[\s\S]*?<\/form>/g) ?? [];
    expect(forms.length).toBeGreaterThan(5);
    expect(forms.every((f) => /<fieldset[^>]*disabled/.test(f))).toBe(true);
    expect(text(h)).toContain("서버 기능 연결 전 화면입니다");
    const wired = render();
    expect(text(wired)).not.toContain("서버 기능 연결 전");
    expect(wired.match(/<fieldset[^>]*disabled/g) ?? []).toHaveLength(0);
    expect(wired.match(/<button[^>]*disabled/g) ?? []).toHaveLength(0);
  });

  it("양식은 action 속성 없이 그린다(제출 이벤트로 보내 실패 때 입력칸을 지킨다)", () => {
    for (const f of render().match(/<form[^>]*>/g) ?? []) expect(f).not.toMatch(/\saction=/);
  });

  it("결과 안내는 B2 코드만, 상태 알림으로", () => {
    expect(render({}, ALL, "entry_changed")).toMatch(/role="status"[\s\S]*그 사이 이 날짜 기록이 바뀌었습니다/);
    expect(render({}, ALL, "blocked")).toContain("승인할 수 없습니다");
    expect(render({}, ALL, "saved")).toMatch(/ds-notice--info[\s\S]*저장했습니다/);
    for (const bad of ["ENTRY_CHANGED", "approved", "<script>x</script>", "toString"]) {
      const h = render({}, ALL, bad);
      expect([bad, h.includes('role="status"')]).toEqual([bad, false]);
      expect(h).not.toMatch(/<script>x|&lt;script/);
    }
  });

  it("최근 변경에는 입력자 id 없이 '나/다른 관리자'만, 시각은 KST, 날짜와 사유", () => {
    const t = text(render({ events: [...base.events, { type: "snapshot_rejected", at: "2027-01-14T01:00:00.000Z", byMe: false, reason: "거리 오타", date: null }] }));
    expect(t).toContain("2027. 1. 15. 00:30 나 · 기록 입력 · 2027. 1. 14.");
    expect(t).toContain("2027. 1. 14. 10:00 다른 관리자 · 반려 · 사유: 거리 오타");
  });

  it("배치 정리 R2(AGY 시안 LAYOUT-CLEANUP R2): 오른쪽 열에 입력 → 입력한 기록 → 시작일 → 홈 공개와 승인 → 최근 변경 순서", () => {
    const h = render();
    const at = (id: string) => h.indexOf(`id="${id}"`);
    const order = ["train-admin-new", "train-admin-list", "train-admin-start", "train-admin-status", "train-admin-events"].map(at);
    // Strava가 있으면 왼쪽 열 Strava, 오른쪽 열 하나(ds-train-stack)에 다섯 구역이 모두 들어간다
    const withSide = renderToStaticMarkup(createElement(TrainingAdminView, { overview: base, actions: ALL, notice: null, strava: createElement("section", { id: "strava-side" }, "S") }));
    const pair = withSide.indexOf('class="ds-st-pair"'), side = withSide.indexOf('id="strava-side"'), stack = withSide.indexOf('class="ds-train-stack"');
    expect(pair).toBeGreaterThan(-1);
    expect(pair < side && side < stack).toBe(true);
    const inStack = withSide.slice(stack);
    for (const id of ["train-admin-new", "train-admin-list", "train-admin-start", "train-admin-status", "train-admin-events"]) expect(inStack).toContain(`id="${id}"`);
    expect(withSide.match(/class="ds-train-stack"/g) ?? []).toHaveLength(1);
    expect(order.every((n) => n >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(h).not.toContain('id="train-admin-today"');
    // /admin은 상단 메뉴와 같은 곳으로 가므로 '관리로 돌아가기' 링크를 뺀다(로그인 링크는 남김)
    const page = readFileSync(join(process.cwd(), "src/app/admin/training/page.tsx"), "utf8");
    expect(page).not.toContain("관리로 돌아가기");
    expect(page).not.toMatch(/href="\/admin"/);
    expect(page).toContain('pathname: "/login", query: { returnTo: "/admin/training" }');
    // 접는 카드 셋, 제목 h2는 summary 안
    expect(h.match(/<details class="ds-train-fold"/g) ?? []).toHaveLength(3);
    for (const id of ["train-admin-status", "train-admin-start", "train-admin-events"]) {
      expect(h).toMatch(new RegExp(`<summary><h2 id="${id}"`));
    }
  });

  it("홈 공개와 승인: 승인 대기가 있으면 펼침, 없으면 접힘. 상태는 글 딱지로", () => {
    const fold = (h: string) => (h.match(/<details class="ds-train-fold"[^>]*>\s*<summary><h2 id="train-admin-status"[\s\S]*?<\/summary>/) ?? [""])[0];
    const withPending = fold(render());
    expect(withPending).toMatch(/<details class="ds-train-fold" open=""/);
    expect(text(withPending)).toContain("승인 대기 있음");
    const live = fold(render({ pending: null }));
    expect(live).not.toContain("open");
    expect(text(live)).toContain("공개 중");
    expect(text(fold(render({ pending: null, approved: null })))).toContain("미공개");
    // 시작일·최근 변경은 늘 접힘
    expect(render().match(/<details class="ds-train-fold" open/g) ?? []).toHaveLength(1);
    expect(text(render())).toMatch(/훈련 시작일 2026\. 12\. 1\./);
    expect(text(render({ settings: { ...base.settings, trainingStartDate: null } }))).toMatch(/훈련 시작일 미정/);
    expect(text(render())).toMatch(/최근 변경 1건/);
    expect(text(render())).toMatch(/입력한 기록 3건/);
  });

  it("사유 칸은 줄바꿈 되는 작은 칸(textarea 한 줄), 500자 제한은 그대로", () => {
    const h = render();
    const areas = h.match(/<textarea[^>]*>/g) ?? [];
    expect(areas.length).toBeGreaterThan(5);
    for (const a of areas) {
      expect(a).toContain('name="reason"');
      expect(a).toContain('rows="1"');
      expect(a).toContain('class="ds-train-reason"');
      expect(a).toContain('maxLength="500"');
    }
    expect(h).not.toMatch(/<input[^>]*name="reason"/);
  });

  it("화면 파일은 서버·DB를 직접 부르지 않는다(B2 서버 동작만)", () => {
    const dir = join(process.cwd(), "src/app/admin/training/_view");
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), "utf8");
      expect([f, /supabase|service[_-]?role|fetch\(|use server|process\.env|@\/server\/training\/admin"/i.test(src)]).toEqual([f, false]);
    }
  });
});
