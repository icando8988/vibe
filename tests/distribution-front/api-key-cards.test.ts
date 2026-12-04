/**
 * API 등록 화면 키 카드(Design 사양 4-2, Backend 계약 3절) 판정·마크업 회귀 시험.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KEY_NOTICE, deleteWarning, keyAnchor, keyNotice, keyStateFact } from "@/app/admin/distribution/connections/api-key-model";
import { API_KEY_PROVIDERS } from "@/server/distribution/api-keys/core";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("키 카드 판정", () => {
  it("상태 글: 등록됨·서버 설정값은 실제 값, 미등록은 연결 대기", () => {
    expect(keyStateFact("registered")).toEqual({ tone: "value", text: "등록됨" });
    expect(keyStateFact("server_env")).toEqual({ tone: "value", text: "서버 설정값 사용 중" });
    expect(keyStateFact("missing")).toEqual({ tone: "waiting", text: "미등록" });
  });
  it("조각 주소는 provider마다 다르고 밑줄 없음", () => {
    const ids = API_KEY_PROVIDERS.map(keyAnchor);
    expect(new Set(ids).size).toBe(ids.length);
    expect(keyAnchor("openai_api_key")).toBe("key-openai-api-key");
  });
  it("삭제 확인 문장에 쓰는 곳을 넣는다", () => {
    expect(deleteWarning({ usedBy: ["글 생성"] })).toContain("글 생성을(를) 쓸 수 없게");
    expect(deleteWarning({ usedBy: [] })).toContain("이 키를 쓰는 기능");
  });
  it("결과 안내는 허용 목록 코드만, 계약의 6종 모두", () => {
    expect(Object.keys(KEY_NOTICE).sort()).toEqual(["key_deleted", "key_denied", "key_failed", "key_invalid", "key_saved", "key_storage_not_ready"]);
    for (const bad of ["", "toString", "__proto__", "constructor", "saved", undefined, ["key_saved"]]) expect(keyNotice(bad)).toBeNull();
    expect(keyNotice("key_saved")?.tone).toBe("info");
    expect(keyNotice("key_invalid")?.tone).toBe("error");
  });
});

describe("키 줄 마크업(한 열 섹션, IT12master msg_1ed4abf8cad2)", () => {
  const row = src("src/app/admin/distribution/connections/key-row.tsx");
  const cards = src("src/app/admin/distribution/connections/api-key-cards.tsx");
  it("입력칸은 password·빈칸·자동완성 끔, 값 속성 없음", () => {
    expect(row).toMatch(/name="value" type="password" autoComplete="off" spellCheck=\{false\} autoCapitalize="off" required/);
    expect(row).not.toMatch(/name="value"[^>]*(defaultValue|value=)/);
  });
  it("저장·삭제는 지금 서버 동작 양식, 삭제는 confirm=yes와 위험 단추, 브라우저 확인 창 없음", () => {
    expect(row).toContain('import { deleteApiKeyAction, saveApiKeyAction } from "./api-key-actions";');
    expect(row).toContain("action={saveApiKeyAction}");
    expect(row).toContain("action={deleteApiKeyAction}");
    expect(row).toContain('name="confirm" value="yes"');
    expect(row).toContain("ds-button--danger");
    expect(row).not.toMatch(/window\.confirm|confirm\(/);
  });
  it("저장소 준비 전이면 입력·수정·삭제를 그리지 않는다", () => {
    expect(cards).toMatch(/const writable = result\.storage === "ready"/);
    expect(row).toContain("const showSave = writable && (item.missing || mode === \"edit\")");
    expect(row).toContain("{writable && !item.missing && mode === null ? (");
    expect(row).toContain('{writable && mode === "delete" ? (');
  });
  it("Design K1: 줄마다 반복되는 단추에 숨김 키 이름(한 덩어리 문자열)", () => {
    expect(row).toContain("const keyName = ` — ${item.label}`;");
    expect(row.split('<span className="ds-visually-hidden">{keyName}</span></button>').length - 1).toBe(6);
  });
  it("브라우저 부품에는 원문을 넘기지 않는다(가린 값 글자만)", () => {
    expect(row).not.toMatch(/serverEffectiveEnv|readOperatorApiKey|decrypt/);
    expect(cards).not.toMatch(/serverEffectiveEnv|readOperatorApiKey|decrypt/);
  });
  it("연결 화면이 키 묶음·가린 값·결과 안내를 그린다", () => {
    const page = src("src/app/admin/distribution/connections/page.tsx");
    expect(page).toContain("listApiKeyStatus()");
    expect(page).toContain("const previews = await keyPreviews(keys);");
    expect(page).toContain("<ApiKeyCards result={keys} prefs={aiPrefs} previews={previews} />");
    expect(page).toContain("readAiPreferences()");
    expect(page).toContain("keyNotice(params.notice)");
  });
});
