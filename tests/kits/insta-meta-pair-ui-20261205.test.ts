import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { META_APP_PAIR_KEYS, metaAppPairSource, type MetaAppKeyName } from "@/server/kit-instagram/lib/metaAppPair";

const read = (p: string) => readFileSync(p, "utf8");
const SETTINGS = read("src/app/admin/automation/instagram/settings/page.tsx");

// 화면과 같은 식: 단추 조건, 쌍 깨짐 안내 조건. Instagram 앱(meta_app_*) 칸은 2026-12-06 삭제 → Facebook 앱 두 칸만
const NAMES: readonly MetaAppKeyName[] = ["facebook_app_id", "facebook_app_secret"];
type Saved = MetaAppKeyName | "meta_app_id" | "meta_app_secret"; // 뒤 둘: 옛 저장값(판정에 쓰지 않음)
const screen = (saved: Saved[]) => {
  const has = (p: MetaAppKeyName) => saved.includes(p);
  const show = metaAppPairSource(has) !== null;
  return { show, broken: !show && NAMES.some(has) };
};

describe("인스타 설정 화면 연결 단추 = 서버 같은 칸 쌍 판정", () => {
  it("단추 조건은 Backend metaAppPairSource를 그대로 쓴다(직접 조합 식 없음)", () => {
    expect(SETTINGS).toContain('import { META_APP_PAIR_KEYS, metaAppPairSource } from "@/server/kit-instagram/lib/metaAppPair";');
    expect(SETTINGS).toContain("const hasMetaKeys = metaAppPairSource((p) => keyMap.has(p)) !== null;");
    expect(SETTINGS).not.toMatch(/keyMap\.has\("meta_app_id"\) && keyMap\.has\("meta_app_secret"\)/);
    expect(SETTINGS).not.toMatch(/keyMap\.has\("facebook_app_id"\) && keyMap\.has\("facebook_app_secret"\)/);
    expect(SETTINGS).toContain('const hasUnifiedKeys = hasMetaKeys && keyMap.has("unified_config_id");');
  });

  it("쌍이 깨지면 '함께 저장' 안내, 아무것도 없으면 원래 안내", () => {
    expect(SETTINGS).toContain("const metaPairBroken = !hasMetaKeys && META_APP_KEY_NAMES.some((p) => keyMap.has(p));");
    expect(SETTINGS).toContain("data-meta-pair-hint");
    expect(SETTINGS).toContain("앱 ID와 시크릿 코드를 함께 저장해 주세요.");
    expect(SETTINGS).toContain("Meta 앱 ID/Secret을 등록하면 연결 버튼이 나타납니다.");
    expect(SETTINGS).toMatch(/\) : metaPairBroken \? \(/);
  });

  it("화면 이름 목록은 Backend META_APP_PAIR_KEYS에서 뽑고(글자로 따로 적지 않음) Facebook 두 칸과 같다", () => {
    expect(SETTINGS).toContain("const META_APP_KEY_NAMES = Object.values(META_APP_PAIR_KEYS).flatMap((k) => [k.id, k.secret]);");
    expect(SETTINGS).not.toMatch(/META_APP_KEY_NAMES[^=]*=\s*\[/);
    const names = Object.values(META_APP_PAIR_KEYS).flatMap((k) => [k.id, k.secret]).sort();
    expect(names).toEqual([...NAMES].sort());
  });

  it("경우별: 단추와 안내가 서버 판정과 맞는다", () => {
    expect(screen([])).toEqual({ show: false, broken: false });
    expect(screen(["facebook_app_id", "facebook_app_secret"])).toEqual({ show: true, broken: false });
    // 옛 meta 칸 쌍만 남아 있으면 단추 없음·쌍 깨짐 안내도 없음(원래 안내) — 서버도 연결하지 않음
    expect(screen(["meta_app_id", "meta_app_secret"])).toEqual({ show: false, broken: false });
    // fb ID만 + 옛 meta 쌍 → 서버가 meta 쌍을 쓰지 않으므로 단추 없음, Facebook 쌍 깨짐 안내
    expect(screen(["facebook_app_id", "meta_app_id", "meta_app_secret"])).toEqual({ show: false, broken: true });
    expect(metaAppPairSource((p) => (["facebook_app_id", "meta_app_id", "meta_app_secret"] as string[]).includes(p))).toBeNull();
    // 반쪽만
    expect(screen(["facebook_app_id"])).toEqual({ show: false, broken: true });
    expect(screen(["meta_app_secret"])).toEqual({ show: false, broken: false });
    expect(screen(["facebook_app_id", "meta_app_secret"])).toEqual({ show: false, broken: true });
  });
});
