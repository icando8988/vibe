import { NextResponse } from "next/server";
import { checkProgramAccessApi } from "@/server/kit-instagram/lib/cardnews/access";
import { getRegisteredApiKeys } from "@/server/kit-instagram/lib/cardnews/apiKeys";
import { KEY_SETTINGS_HREF, KEY_SETTINGS_MESSAGE } from "@/server/kit-instagram/lib/operatorKeys";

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

// 이식: 키 저장·삭제는 사이트 연결 관리 화면에서만(키 저장소 암호화).
async function keysManagedElsewhere() {
  const access = await checkProgramAccessApi();
  if (!access.allowed) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }
  return NextResponse.json({ error: KEY_SETTINGS_MESSAGE, settingsHref: KEY_SETTINGS_HREF }, { status: 409 });
}

export async function POST() {
  return keysManagedElsewhere();
}

export async function DELETE() {
  return keysManagedElsewhere();
}
