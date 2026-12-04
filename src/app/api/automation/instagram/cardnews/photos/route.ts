import { NextResponse } from "next/server";
import sharp from "sharp";
import { authorize } from "@/server/kit-instagram/lib/cardnews/apiGuard";
import { getUserApiKey } from "@/server/kit-instagram/lib/cardnews/apiKeys";
import { optimizeBackground } from "@/server/kit-instagram/lib/cardnews/ai/imageOptimize";
import { downloadPhoto, isPhotoProvider, PhotoError, providerLabel, searchPhotos } from "@/server/kit-instagram/lib/cardnews/photoSearch";
import { createAdminClient } from "@/server/kit-instagram/lib/cardnews/supabase/admin";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/**
 * 배경 무료 사진(v1.63).
 * - search: 회원 본인 Pixabay·Pexels 키로 12장 검색(무료, 결과는 저장하지 않음)
 * - pick: 고른 사진(제공처 이미지 서버 주소만)을 받아 WebP로 줄여 이 회원 폴더에 저장 → 공개 주소(인스타 게시에 필요). target "feed"면 피드 직접 첨부용 JPEG(insta-post-images)
 */
export async function POST(request: Request) {
  try {
    const gate = await authorize();
    if (!gate.ok) return gate.response;
    const userId = gate.auth.user.id;
    const body = rec(await request.json());

    if (body.action === "pick") {
      const photo = await downloadPhoto(body.url);
      // v1.65: 피드 새 글 「직접 첨부」용 — 직접 첨부와 같은 insta-post-images/<회원>/ 에 JPEG(긴 변 1440px 이하)로. 피드 게시는 형식을 바꾸지 않고 보내므로 JPEG로 저장한다.
      if (body.target === "feed") {
        const jpeg = await sharp(photo.bytes).rotate().resize({ width: 1440, height: 1440, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
        const feedPath = `${userId}/${crypto.randomUUID()}.jpg`;
        const feedAdmin = createAdminClient();
        const { error: feedError } = await feedAdmin.storage.from("insta-post-images").upload(feedPath, jpeg, { contentType: "image/jpeg", upsert: false });
        if (feedError) {
          console.error("feed photo upload error:", feedError.message.slice(0, 200));
          return NextResponse.json({ error: "사진을 저장하지 못했습니다. 잠시 뒤 다시 시도해주세요." }, { status: 500 });
        }
        return NextResponse.json({ url: feedAdmin.storage.from("insta-post-images").getPublicUrl(feedPath).data.publicUrl });
      }
      const optimized = await optimizeBackground(photo.bytes, photo.mime);
      const path = `${userId}/${crypto.randomUUID()}.${optimized.ext}`;
      const admin = createAdminClient();
      const { error } = await admin.storage.from("cardnews-images").upload(path, optimized.bytes, { contentType: optimized.mime, upsert: false });
      if (error) {
        console.error("cardnews photo upload error:", error.message.slice(0, 200));
        return NextResponse.json({ error: "사진을 저장하지 못했습니다. 잠시 뒤 다시 시도해주세요." }, { status: 500 });
      }
      const { data } = admin.storage.from("cardnews-images").getPublicUrl(path);
      return NextResponse.json({ url: data.publicUrl });
    }

    const provider = body.provider;
    if (!isPhotoProvider(provider)) return NextResponse.json({ error: "사진 제공처를 골라주세요." }, { status: 400 });
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 100) : "";
    if (!query) return NextResponse.json({ error: "검색어를 넣어주세요." }, { status: 400 });
    const ratio = body.ratio === "1:1" ? "1:1" : "4:5";

    const key = await getUserApiKey(userId, provider);
    if (!key) {
      return NextResponse.json(
        { error: `${providerLabel(provider)} API 키가 없습니다. [API키등록·플랫폼연동]에서 본인 키를 먼저 등록해주세요(무료 발급).`, needApiKey: true, provider },
        { status: 400 }
      );
    }
    return NextResponse.json({ photos: await searchPhotos(provider, key, query, ratio) });
  } catch (err) {
    if (err instanceof PhotoError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: "사진 처리 중 오류가 발생했습니다. 잠시 뒤 다시 시도해주세요." }, { status: 502 });
  }
}
