// 자동화 키트 크롬 확장 ZIP 만들기(공용 빌드 훅, package.json "prebuild"). 2026-12-04 · CC-BACKEND-01 · 공용 바탕 2판.
// 키트 원본 scripts/build-extension-archive.mjs(블로그 v1.07)의 독립 운영 치환 규칙을 사이트에 맞춘 것:
//   - extension/<키트>/ 를 임시 폴더로 복사 → __SITE_URL__·__SUPABASE_URL__ 자리를 사이트 주소로 채움 → public/downloads/<이름>-latest.zip
//   - 확장 폴더가 없거나(키트가 아직 안 들어옴) 주소 환경변수가 https 주소가 아니면 만들지 않고 건너뛴다(빌드는 계속).
//   - .env 파일은 읽지 않는다. Vercel 빌드 환경변수(NEXT_PUBLIC_SITE_URL·NEXT_PUBLIC_SUPABASE_URL)만 쓴다. 둘 다 공개 값이다.
//   - 결과 ZIP은 빌드 산출물이라 git에 넣지 않는다(.gitignore).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** 확장 폴더 → 내려받기 ZIP 이름. 화면 링크(/downloads/<zip>-latest.zip)와 같아야 한다. */
export const KIT_EXTENSIONS = Object.freeze([
  { dir: "extension/blog-kit", zip: "ai-auto-blog-extension" },
  { dir: "extension/tistory-kit", zip: "tistory-auto-blog-extension", downloadDir: "extension-downloads" },
]);
export const MARKERS = Object.freeze({ site: "__SITE_URL__", supabase: "__SUPABASE_URL__" });
const TEXT_FILE = /\.(js|json|html|css)$/;

/** https://호스트 만(경로·공백 없음). 끝 / 와 BOM은 떼고 본다. 아니면 null. */
export function httpsOrigin(raw) {
  const v = String(raw ?? "").replace(/^\uFEFF/, "").trim().replace(/\/$/, "");
  return /^https:\/\/[^/\s]+$/.test(v) ? v : null;
}

/** 자리 표시를 채운 글. */
export function fillMarkers(text, siteUrl, supabaseUrl) {
  return text.split(MARKERS.site).join(siteUrl).split(MARKERS.supabase).join(supabaseUrl);
}

/** 채운 뒤에도 자리 표시가 남았거나, 사이트 것이 아닌 Supabase 주소가 있으면 true(그 ZIP은 만들지 않는다). */
export function hasLeftover(text, supabaseUrl) {
  if (text.includes(MARKERS.site) || text.includes(MARKERS.supabase)) return true;
  return (text.match(/https:\/\/[a-z0-9]+\.supabase\.co/g) ?? []).some((u) => u !== supabaseUrl);
}

/** 무엇을 할지 정한다(파일을 건드리지 않음). */
export function planKitZips(env, exists) {
  const siteUrl = httpsOrigin(env.NEXT_PUBLIC_SITE_URL);
  const supabaseUrl = httpsOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
  return KIT_EXTENSIONS.map((k) => {
    if (!exists(path.join(k.dir, "manifest.json"))) return { ...k, action: "skip", reason: "확장 폴더 없음" };
    if (!siteUrl || !supabaseUrl) return { ...k, action: "skip", reason: "NEXT_PUBLIC_SITE_URL·NEXT_PUBLIC_SUPABASE_URL(https://…) 없음" };
    return { ...k, action: "build", siteUrl, supabaseUrl };
  });
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

async function zipDir(sourceDir, outFile) {
  const { default: archiver } = await import("archiver");
  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outFile);
    const archive = archiver("zip", { zlib: { level: 9 } });
    output.on("close", resolve);
    output.on("error", reject);
    archive.on("error", reject);
    archive.pipe(output);
    archive.directory(sourceDir, false);
    archive.finalize();
  });
}

export async function buildKitZips(root, env) {
  const results = [];
  for (const p of planKitZips(env, (rel) => fs.existsSync(path.join(root, rel)))) {
    if (p.action === "skip") {
      console.log(`확장 ZIP 건너뜀(${p.zip}): ${p.reason}`);
      results.push(p);
      continue;
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kit-ext-"));
    try {
      fs.cpSync(path.join(root, p.dir), tmp, { recursive: true });
      const left = [];
      for (const file of walk(tmp)) {
        if (!TEXT_FILE.test(file)) continue;
        const text = fillMarkers(fs.readFileSync(file, "utf8"), p.siteUrl, p.supabaseUrl);
        fs.writeFileSync(file, text);
        if (hasLeftover(text, p.supabaseUrl)) left.push(path.relative(tmp, file));
      }
      if (left.length) throw new Error(`확장 ${p.dir}에 자리 표시나 다른 Supabase 주소가 남았습니다: ${left.join(", ")}`);
      const downloads = path.join(root, p.downloadDir ?? "public/downloads");
      fs.mkdirSync(downloads, { recursive: true });
      const out = path.join(downloads, `${p.zip}-latest.zip`);
      await zipDir(tmp, out);
      console.log(`확장 ZIP 만듦: ${path.relative(root, out)} (${fs.statSync(out).size} bytes)`);
      results.push({ ...p, out });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  await buildKitZips(root, process.env);
}
