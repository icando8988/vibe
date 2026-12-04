import { NextResponse } from "next/server";
import { checkProgramAccessApi } from "@/kits/threads/lib/access";
import { getUserApiKey } from "@/kits/threads/lib/apiKeys";
import { downloadPhoto, isPhotoProvider, PhotoError, providerLabel, searchPhotos } from "@/kits/threads/lib/photoSearch";
import { createClient } from "@/kits/threads/lib/supabase/server";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const maxDuration = 60;
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? v as Record<string, unknown> : {});
export async function POST(request: Request) {
  try {
    const access = await checkProgramAccessApi();
    if (!access.allowed) return NextResponse.json({ error: access.error }, { status: access.status });
    const userId = access.user.id;
    const body = rec(await request.json());
    const supabase = await createClient();
    if (body.action === "pick") {
      const photo = await downloadPhoto(body.url);
      const ext = photo.mime === "image/jpeg" ? "jpg" : photo.mime === "image/png" ? "png" : null;
      if (!ext) return NextResponse.json({ error: "Threads는 JPEG 또는 PNG만 선택할 수 있습니다." }, { status: 400 });
      const path = `${userId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from("post-images").upload(path, photo.bytes, { contentType: photo.mime, upsert: false });
      if (error) return NextResponse.json({ error: "사진을 저장하지 못했습니다." }, { status: 500 });
      return NextResponse.json({ url: supabase.storage.from("post-images").getPublicUrl(path).data.publicUrl });
    }
    const provider = body.provider;
    if (!isPhotoProvider(provider)) return NextResponse.json({ error: "사진 제공자를 선택해 주세요." }, { status: 400 });
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 100) : "";
    if (!query) return NextResponse.json({ error: "검색어를 입력해 주세요." }, { status: 400 });
    const key = await getUserApiKey(supabase, userId, provider);
    if (!key) return NextResponse.json({ error: `${providerLabel(provider)} API 키를 관리자 API 키 화면에서 등록해 주세요.`, needApiKey: true, provider }, { status: 400 });
    return NextResponse.json({ photos: await searchPhotos(provider, key, query, "4:5") });
  } catch (error) {
    if (error instanceof PhotoError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "사진 처리에 실패했습니다." }, { status: 502 });
  }
}
