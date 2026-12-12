import { NextResponse } from "next/server";
import { checkProgramAccessApi } from "@/server/kit-instagram/lib/cardnews/access";
import { getRegisteredApiKeys } from "@/server/kit-instagram/lib/cardnews/apiKeys";
import { KEY_SETTINGS_HREF, KEY_SETTINGS_MESSAGE, memberKeyFor } from "@/server/kit-instagram/lib/operatorKeys";
import { deleteMemberApiKey, saveMemberApiKey } from "@/server/member-channels/service";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET() {
  try {
    const access = await checkProgramAccessApi();
    if (!access.allowed) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }
    const keys = await getRegisteredApiKeys(access.user.id);
    return NextResponse.json({ keys });
  } catch (err) {
    return NextResponse.json({ error: "키 상태를 읽지 못했습니다." }, { status: 500 });
  }
}

// 12-12: AI 키(openai·gemini·anthropic)는 내 계정 키 저장소(암호화)에 저장·삭제(원본처럼 이 화면에서).
// cron-job.org 등 공용 전용 키는 예전처럼 관리자 연결 관리 화면에서만.
const managedElsewhere = () => NextResponse.json({ error: KEY_SETTINGS_MESSAGE, settingsHref: KEY_SETTINGS_HREF }, { status: 409 });

export async function POST(req: Request) {
  const access = await checkProgramAccessApi();
  if (!access.allowed) return NextResponse.json({ error: access.error }, { status: access.status });
  const body = (await req.json().catch(() => null)) as { provider?: unknown; apiKey?: unknown } | null;
  const provider = memberKeyFor(body?.provider);
  if (!provider) return managedElsewhere();
  const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
  if (!apiKey) return NextResponse.json({ error: "API 키를 입력해주세요." }, { status: 400 });
  const saved = await saveMemberApiKey(provider, apiKey);
  if (!saved.ok) {
    return saved.reason === "invalid_input"
      ? NextResponse.json({ error: "API 키 형식을 확인해주세요." }, { status: 400 })
      : NextResponse.json({ error: "내 계정 API 키 저장을 완료하지 못했습니다." }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const access = await checkProgramAccessApi();
  if (!access.allowed) return NextResponse.json({ error: access.error }, { status: access.status });
  const provider = memberKeyFor(new URL(req.url).searchParams.get("provider"));
  if (!provider) return managedElsewhere();
  const deleted = await deleteMemberApiKey(provider);
  if (!deleted.ok) return NextResponse.json({ error: "내 계정 API 키 삭제를 완료하지 못했습니다." }, { status: 500 });
  if (!deleted.deleted) return NextResponse.json({ error: "내 계정에 저장된 키가 없습니다(공용 키는 관리자 연결 관리 화면에서 지웁니다)." }, { status: 409 });
  return NextResponse.json({ ok: true });
}
