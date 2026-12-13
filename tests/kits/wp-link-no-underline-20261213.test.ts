import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// 워드프레스 키트 링크 밑줄 제거(주인님 지시 msg_078562280c96)와 문장 안 링크 구분(R3·조건부 보완 msg_aaeff007d968)을 합친 시험.
vi.mock("@/kits/wp/lib/deployment", () => ({
  SITE_URL: "https://www.example.invalid",
  KEYS_URL: "/admin/automation/wp/settings",
  KEYS_LABEL: "AI 키·모델",
  GOOGLE_APP_GUIDE_URL: "/admin/automation/wp/guide#step3",
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/admin/automation/wp/write",
}));

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const css = read("src/app/admin/automation/wp/kit-wp.css");

// CSS를 규칙 단위로 나눈다(주석 제거, 선택자 목록은 :is() 안 쉼표를 나누지 않는다).
type Rule = { selectors: string[]; body: string };
const rules: Rule[] = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
  selectors: (m[1] ?? "").split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean),
  body: m[2] ?? "",
}));
const rulesWith = (selector: string) => rules.filter((r) => r.selectors.includes(selector));

// 링크 태그를 하나씩(줄이 아니라 태그 단위로) 읽는다: 자기 className과 링크 글 앞부분.
type Tag = { file: string; cls: string; text: string };
const kitFiles = (dir: string): string[] =>
  readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? kitFiles(join(dir, e.name)) : e.name.endsWith(".tsx") ? [join(dir, e.name)] : [],
  );
const tags: Tag[] = [...kitFiles("src/kits/wp"), ...kitFiles("src/app/admin/automation/wp")].flatMap((f) => {
  const src = read(f);
  return [...src.matchAll(/<(?:a|Link)\s[^>]*?>/g)].map((m) => ({
    file: relative(process.cwd(), join(process.cwd(), f)).split(sep).join("/"),
    cls: (m[0].match(/className=(\{`[^`]*`\}|"[^"]*"|\{[^}]*\})/) ?? [, ""])[1] ?? "",
    text: src.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 40).replace(/\s+/g, " ").trim(),
  }));
});
const tag = (file: string, text: string) => {
  const found = tags.filter((t) => t.file === file && t.text.startsWith(text));
  expect(found, `${file}: ${text}`).toHaveLength(1);
  return found[0] as Tag;
};

describe("워드프레스 키트 링크 밑줄 제거", () => {
  it("키트 레이아웃이 .kit-wp 감싸개와 kit-wp.css를 쓴다(범위는 이 감싸개 안뿐)", () => {
    const layout = read("src/app/admin/automation/wp/layout.tsx");
    expect(layout).toContain('import "./kit-wp.css";');
    expect(layout).toContain('className="kit-wp ');
  });

  it(".kit-wp 안 모든 링크(공용 원문 띠의 '원문 보기' 포함)의 기본·hover 밑줄을 한 규칙으로 없앤다", () => {
    const off = rules.filter((r) => /text-decoration/.test(r.body));
    expect(off).toHaveLength(1);
    expect(off[0]?.selectors).toEqual([".kit-wp a", ".kit-wp a:hover", ".kit-wp .ds-cs-kit-slot a.ds-text-link"]);
    expect(off[0]?.body.trim()).toBe("text-decoration: none;");
    expect(css).not.toContain("underline;");
  });

  it("링크 글자색은 바꾸지 않는다(색 초기화 규칙 없음, 원고 미리보기 링크 색 그대로)", () => {
    expect(css).not.toMatch(/:where\(\.kit-wp\)\s*a/);
    expect(rules.some((r) => r.selectors.some((s) => /\ba$/.test(s)) && /color:\s*inherit/.test(r.body))).toBe(false);
    expect(rulesWith(".kit-wp .wba-article a")[0]?.body.trim()).toBe("color: var(--wp);");
  });

  it("문장 안 링크·원고 미리보기 링크·원문 보기는 색과 무관한 테두리 상자로 구분한다", () => {
    const [box] = rules.filter((r) => /border:/.test(r.body) && r.selectors.includes(".kit-wp :is(a.wp-inline-link, .wba-article a)"));
    expect(box?.selectors).toEqual([".kit-wp :is(a.wp-inline-link, .wba-article a)", ".kit-wp .ds-cs-kit-slot a.ds-text-link"]);
    for (const d of ["border: 1px solid #6b86a1;", "box-decoration-break: clone;", "-webkit-box-decoration-break: clone;", "overflow-wrap: break-word;"]) expect(box?.body).toContain(d);
    expect(rulesWith(".kit-wp .ds-cs-kit-slot a.ds-text-link:hover")[0]?.body).toContain("background: #e0eefb;");
  });

  it("새 규칙은 모두 .kit-wp 안에만 걸린다", () => {
    for (const r of rules) for (const s of r.selectors) expect(s, s).toMatch(/^\.kit-wp\b/);
  });

  it("문장 안 링크마다 wp-inline-link가 있고 밑줄 클래스는 없다(조건부로만 보이는 링크 포함)", () => {
    const inText: Array<[string, string]> = [
      ["src/kits/wp/components/collector/CollectorClient.tsx", "{KEYS_LABEL} ↗"], // message.needKey
      ["src/kits/wp/components/collector/CollectorClient.tsx", "⚙️ AI 키·모델에서 상태 보기"], // message.needKey
      ["src/kits/wp/components/collector/CollectorClient.tsx", "설정에서 Perplexity 확인하기"], // message.perplexitySettings
      ["src/kits/wp/components/collector/SourceForms.tsx", "설정에서 변경"], // modeLabel
      ["src/kits/wp/components/draft/PublishPanel.tsx", '{post.platform === "blogger"'], // 연결 전
      ["src/kits/wp/components/draft/WriteForm.tsx", "글 수집으로 가기"], // sourceError
      ["src/kits/wp/components/draft/WriteForm.tsx", "{KEYS_LABEL}</a>에서 한 번만"], // !hasKey
      ["src/kits/wp/components/draft/WriteForm.tsx", "발행 허브에서 연결"], // !connected.wordpress
      ["src/kits/wp/components/draft/WriteForm.tsx", "블로그 연결에서 연결"], // !connected.blogger
      ["src/kits/wp/components/draft/WriteForm.tsx", "키 등록하러 가기"], // error.needKey
      ["src/app/admin/automation/wp/guide/page.tsx", "발행 허브 연결 설정</Link>에서 워드프레스"],
      ["src/app/admin/automation/wp/guide/page.tsx", "원고 만들기"],
    ];
    for (const [file, text] of inText) {
      const t = tag(file, text);
      expect(t.cls, `${file}: ${text}`).toMatch(/\bwp-inline-link\b/);
      expect(t.cls, `${file}: ${text}`).not.toMatch(/\bunderline\b/);
    }
    const guide = read("src/app/admin/automation/wp/guide/page.tsx");
    expect(guide).toContain('const A = "wp-inline-link font-bold text-[color:var(--wp)]";');
    expect(tags.filter((t) => t.file.endsWith("guide/page.tsx") && t.cls === "{A}")).toHaveLength(7);
  });

  it("밑줄 클래스가 남은 링크는 문장 밖에 따로 있는 링크(허용 목록)뿐이다", () => {
    const standalone = [
      "src/kits/wp/components/collector/MaterialCard.tsx|",
      "src/kits/wp/components/collector/SourceEvidence.tsx|{url}",
      "src/app/admin/automation/wp/dashboard/page.tsx|글 열기 ↗",
      "src/app/admin/automation/wp/posts/page.tsx|{p.title",
      "src/app/admin/automation/wp/posts/page.tsx|열기 ↗",
      "src/app/admin/automation/wp/posts/page.tsx|확인하기",
      "src/app/admin/automation/wp/settings/page.tsx|📖 발급 매뉴얼",
      "src/app/admin/automation/wp/settings/page.tsx|발급받는 곳 ↗",
    ];
    const leftovers = tags.filter((t) => /\bunderline\b/.test(t.cls) && !/\bwp-inline-link\b/.test(t.cls));
    for (const t of leftovers) expect(standalone.some((s) => { const [f, x = ""] = s.split("|"); return t.file === f && t.text.startsWith(x); }), `${t.file}: ${t.text}`).toBe(true);
    expect(leftovers).toHaveLength(standalone.length);
  });
});

describe("조건부 링크를 실제로 그려 보기", () => {
  it("원고 만들기: 키가 없고 연결 전이면 Claude 키 링크와 연결 링크에 표식이 붙는다", async () => {
    const { WriteForm } = await import("@/kits/wp/components/draft/WriteForm");
    const html = renderToStaticMarkup(h(WriteForm, { hasKey: false, connected: { wordpress: false, blogger: false } }));
    expect(html).toContain("본인 Anthropic(Claude) API 키가 필요합니다.");
    expect(html).toMatch(/<a href="\/admin\/automation\/wp\/settings" target="_blank" rel="noreferrer" class="wp-inline-link font-bold">AI 키·모델<\/a>에서 한 번만/);
    expect(html).toMatch(/<a class="wp-inline-link" href="\/admin\/publish\/settings">발행 허브에서 연결<\/a>/);
  });

  it("원고 만들기: 키가 있고 연결돼 있으면 그 안내 링크는 없다", async () => {
    const { WriteForm } = await import("@/kits/wp/components/draft/WriteForm");
    const html = renderToStaticMarkup(h(WriteForm, { hasKey: true, connected: { wordpress: true, blogger: true } }));
    expect(html).not.toContain("API 키가 필요합니다");
    expect(html).not.toContain("발행 허브에서 연결");
  });

  it("연결 화면: 1단계·4단계 링크에 표식과 낭독에서 숨긴 아이콘이 붙고 이름·대상은 그대로", async () => {
    const { BloggerConnectCard } = await import("@/kits/wp/components/connect/BloggerConnectCard");
    const before = renderToStaticMarkup(h(BloggerConnectCard, { initial: { connected: false, hasApp: false }, result: {} }));
    const after = renderToStaticMarkup(
      h(BloggerConnectCard, {
        initial: { connected: true, hasApp: true, accountId: "x", email: null, needsReconnect: false, blog: { id: "1", name: "내 블로그", url: "https://blog.example.invalid/" } },
        result: {},
      }),
    );
    for (const [html, href, name] of [[before, "/admin/automation/wp/settings", "AI 키·모델"], [after, "https://blog.example.invalid/", "내 블로그"]] as const) {
      const m = html.match(new RegExp(`<a href="${href.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}"[^>]*>(.*?)</a>`));
      expect(m, href).not.toBeNull();
      const whole = m![0];
      const inner = m![1] ?? "";
      expect(whole).toContain('class="wp-inline-link font-bold"');
      expect(whole).toContain('target="_blank"');
      expect(inner).toMatch(/<svg[^>]*aria-hidden="true"[^>]*>/);
      expect(inner).toMatch(/<svg[^>]*focusable="false"[^>]*>/);
      expect(inner).toMatch(/<svg[^>]*class="[^"]*wp-inline-link-icon/);
      expect(inner).not.toMatch(/<title>/);
      expect(inner.replace(/<svg[\s\S]*<\/svg>/, "")).toBe(name);
    }
    expect(rulesWith(".kit-wp .wp-connect a.wp-inline-link")[0]?.body).toContain("color: #174d7d;");
  });
});
