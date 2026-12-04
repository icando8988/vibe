import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
export async function POST() { return NextResponse.json({ error: "Threads 연결 삭제는 관리자 연결 화면에서 처리해 주세요." }, { status: 410 }); }
