/**
 * 쓰레드 자동화 T1(글감 수집) 판정 시험. 계약 BE-THREADS-AUTOMATION-CONTRACT 3절.
 * 12-06: 쓰는 곳 없는 화면(threads-automation-view.tsx)을 지우면서 화면 마크업 시험은 뺐고, 판정 함수 시험만 남겼다.
 */
import { describe, expect, it } from "vitest";
import { COLLECT_NOTICE_CODES, collectNotice, httpsHref, readinessLines } from "@/app/admin/automation/threads/threads-automation-model";

describe("판정", () => {
  it("준비 상태: 없으면 연결 대기 글과 고칠 곳 링크, AI 꺼짐은 링크 없음", () => {
    const off = readinessLines({ openaiKey: false, generationEnabled: false, threadsConnected: false });
    expect(off.map((l) => [l.fact.tone, l.fixHref])).toEqual([
      ["waiting", "/admin/distribution/connections#cn-keys"],
      ["waiting", null],
      ["waiting", "/admin/distribution/connections/threads"],
    ]);
    const on = readinessLines({ openaiKey: true, generationEnabled: true, threadsConnected: true });
    expect(on.map((l) => [l.fact.text, l.fixHref])).toEqual([["등록됨", null], ["켜짐", null], ["연결됨", null]]);
  });
  it("결과 안내: 계약 8종만, count는 1~10 숫자만", () => {
    expect(COLLECT_NOTICE_CODES).toHaveLength(8);
    for (const c of COLLECT_NOTICE_CODES) expect(collectNotice(c, undefined)).not.toBeNull();
    for (const bad of ["", "done", "toString", "__proto__", undefined, ["collect_done"]]) expect(collectNotice(bad, "3")).toBeNull();
    expect(collectNotice("collect_done", "3")?.text).toContain("새 글감 3건");
    for (const n of ["11", "3abc", "<b>", "-1", undefined]) expect(collectNotice("collect_done", n)?.text).not.toMatch(/\d+건/);
    expect(collectNotice("collect_done", "2", "3")?.text).toBe("새 글감 2건을 아래 목록에 넣었습니다. 이미 모은 출처 3건은 건너뛰었습니다.");
    expect(collectNotice("collect_done", "2", "0")?.text).toBe("새 글감 2건을 아래 목록에 넣었습니다.");
    expect(collectNotice("collect_done", "0", "4")?.text).toBe("새로 넣은 글감은 없습니다. 이미 모은 출처 4건은 건너뛰었습니다.");
    expect(collectNotice("collect_done", "2", "<x>")?.text).toBe("새 글감 2건을 아래 목록에 넣었습니다.");
    expect(collectNotice("collect_blocked", null)?.tone).toBe("error");
  });
  it("출처 링크는 https만", () => {
    expect(httpsHref("https://example.com/a")).toBe("https://example.com/a");
    for (const bad of ["http://example.com", "javascript:alert(1)", "data:text/html,x", "", null, "not a url"]) expect(httpsHref(bad)).toBeNull();
  });
});
