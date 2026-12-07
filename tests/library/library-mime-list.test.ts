import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIBRARY_BUCKET, LIBRARY_MAX_FILE_BYTES, LIBRARY_QUOTA_BYTES, LIBRARY_TYPES } from "@/server/library/core";

// 버킷 allowed_mime_types(운영 APPLY)와 DB 함수 library_mime_for_ext(migration)가 같은 목록인지 — 한쪽만 고치면 올리기가 막히거나 새어 나간다.
// 형식·상한 함수는 v2(20261207130000)가 다시 정의했다 → 함수 목록은 v2, 표 check는 v1, 버킷 허용 형식은 v2 APPLY가 기준.
const migrationV1 = readFileSync("supabase/migrations/20261206120000_admin_library.sql", "utf8");
const migration = readFileSync("supabase/migrations/20261207130000_library_media_quota.sql", "utf8");
const applyV1 = readFileSync("supabase/operations/library-v1/APPLY.sql", "utf8");
const apply = readFileSync("supabase/operations/library-v2/APPLY.sql", "utf8");

const fnBody = (name: string) => {
  const start = migration.indexOf(`function public.${name}(p_ext text)`);
  if (start < 0) throw new Error(name);
  const open = migration.indexOf("$$", start);
  const close = migration.indexOf("$$", open + 2);
  return migration.slice(open + 2, close);
};
const pairs = (body: string) => [...body.matchAll(/when '([a-z0-9]+)' then '([^']+)'/g)].map((x) => [x[1]!, x[2]!] as const);

describe("자료실 형식 목록", () => {
  const mime = new Map(pairs(fnBody("library_mime_for_ext")));
  const kind = new Map(pairs(fnBody("library_kind_for_ext")));

  it("배정된 확장자 23개(v1 17 + 음악 3 + 영상 3)가 모두 갈래·MIME을 가진다", () => {
    const exts = ["jpg", "jpeg", "png", "webp", "heic", "mp3", "m4a", "wav", "mp4", "mov", "webm", "pdf", "docx", "xlsx", "pptx", "hwp", "txt", "md", "gpx", "kml", "kmz", "geojson", "zip"];
    expect([...kind.keys()].sort()).toEqual([...exts].sort());
    expect([...mime.keys()].sort()).toEqual([...exts].sort());
  });

  it("버킷 허용 MIME = 함수 MIME 집합, 중복 없음", () => {
    const start = apply.indexOf("array[");
    const block = apply.slice(start, apply.indexOf("]", start));
    const bucket = [...block.matchAll(/'([^']+)'/g)].map((x) => x[1]!);
    expect(new Set(bucket)).toEqual(new Set(mime.values()));
    expect(bucket.length).toBe(new Set(bucket).size);
  });

  it("파일 상한 50MB가 표 check와 버킷에서 같다, 버킷은 비공개", () => {
    expect(migrationV1).toContain("byte_size between 1 and 52428800");
    expect(applyV1).toContain("'library-files', 'library-files', false, 52428800");
    // v2는 허용 형식만 바꾼다(크기 한도·비공개 그대로): update 문의 set 칸이 allowed_mime_types 하나뿐
    const sets = [...apply.matchAll(/^\s*set\s+(\w+)/gm)].map((m) => m[1]);
    expect(sets).toEqual(["allowed_mime_types"]);
    expect(LIBRARY_MAX_FILE_BYTES).toBe(52428800);
  });

  it("서버 코드 목록(LIBRARY_TYPES)·용량 상한이 DB와 같다", () => {
    expect(Object.fromEntries(Object.entries(LIBRARY_TYPES).map(([e, t]) => [e, t.mime]))).toEqual(Object.fromEntries(mime));
    expect(Object.fromEntries(Object.entries(LIBRARY_TYPES).map(([e, t]) => [e, t.kind]))).toEqual(Object.fromEntries(kind));
    expect(migration).toContain(`select ${LIBRARY_QUOTA_BYTES}::bigint`);
    expect(LIBRARY_BUCKET).toBe("library-files");
  });
});
