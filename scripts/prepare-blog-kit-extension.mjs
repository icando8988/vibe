// 블로그 키트 크롬 확장(extension/blog-kit)의 주소 자리(__SITE_URL__·__SUPABASE_URL__)를 채워
// 설치용 폴더(.extension-build/blog-kit)를 만든다. 키트 scripts/build-extension-archive.mjs의 치환 규칙과 같다.
// 사용: SITE_URL=https://사이트주소 SUPABASE_URL=https://xxx.supabase.co node scripts/prepare-blog-kit-extension.mjs
// ZIP 묶기(archiver)와 빌드 훅 연결은 공용 package.json 담당(Backend)이 정한다. 비밀값은 넣지 않는다.
import fs from "node:fs";
import path from "node:path";

const origin = (name) => {
  const value = (process.env[name] ?? "").replace(/^\uFEFF/, "").trim().replace(/\/$/, "");
  if (!/^https:\/\/[^/\s]+$/.test(value)) {
    console.error(`${name}에 https://로 시작하고 경로가 없는 주소를 넣어 주세요.`);
    process.exit(1);
  }
  return value;
};

const siteUrl = origin("SITE_URL");
const supabaseUrl = origin("SUPABASE_URL");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const source = path.join(root, "extension", "blog-kit");
const target = path.join(root, ".extension-build", "blog-kit");

fs.rmSync(target, { recursive: true, force: true });
fs.cpSync(source, target, { recursive: true });

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
let changed = 0;
for (const file of walk(target)) {
  if (!/\.(js|json|html|css)$/.test(file)) continue;
  const before = fs.readFileSync(file, "utf8");
  const after = before.split("__SITE_URL__").join(siteUrl).split("__SUPABASE_URL__").join(supabaseUrl);
  if (after !== before) {
    fs.writeFileSync(file, after);
    changed += 1;
  }
}
console.log(`확장 폴더를 만들었습니다: ${path.relative(root, target)} (주소를 채운 파일 ${changed}개)`);
