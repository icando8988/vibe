"use client";

import Link from "next/link";
import { GuideLinkButton } from "@/app/admin/automation/blog/_components/settings/GuideLinkButton";
import { ImageStorageNotice } from "@/app/admin/automation/blog/_components/settings/ImageStorageNotice";
import { ExtensionSettings } from "@/app/admin/automation/blog/_components/settings/ExtensionSettings";
import { EXTENSION_ENABLED } from "@/app/admin/automation/blog/_lib/deployment";
import { MyKeySection } from "@/app/admin/automation/blog/_components/settings/MyKeySection";

export const dynamic = "force-dynamic";

// 원본 v1.07 설정 화면(app/settings/page.tsx)과 같은 제목·칸 순서: 🤖 AI 모델 API 키 → 확장 → 보관 기간 안내 → 📖 연동 매뉴얼.
// 사이트에서 바꾼 것은 키 칸 하나뿐 — 12-12부터 원본처럼 이 화면에서 내 키를 넣는다(내 계정 암호화 저장소, MyKeySection).
// 내 키가 없으면 공용 키를 쓰고, 공용 키 화면 링크는 그대로 둔다.
// 매뉴얼 단추 목록은 원본 GUIDE_LINKS 그대로(공개 매뉴얼 게시판 글 번호).
const GUIDE_LINKS: { guideId: string; label: string }[] = [
  { guideId: "1c5c24e2-15d4-49b8-b907-0ac6843dee3a", label: "OpenAI API 키 발급받기" },
  { guideId: "d03f65c2-efbb-421f-a041-a075562e3b7a", label: "Anthropic Claude API 키 발급받기" },
  { guideId: "f442cd37-f1e0-42a7-a3de-f9a9acf47cc4", label: "Google Gemini API 키 발급받기" },
  { guideId: "1df95d8b-6a27-4de0-b1d9-8bbc218534ad", label: "Perplexity API 키 발급받기" },
  { guideId: "72d39d06-a7ca-4ab0-8327-f9bb085ac394", label: "YouTube Data API 키 발급받기 (쇼츠 검색·분석용)" },
];

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="mb-2 text-2xl font-bold text-zinc-900">API 키 설정</h1>
      <p className="mb-6 text-sm text-zinc-600">
        AI 글·이미지 생성은 내 계정에 등록한 API 키를 먼저 쓰고, 없으면 사이트 공용 키를 씁니다. 내 키는 내 계정의 다른 자동화(쓰레드·인스타·워드프레스)에서도 함께 쓰입니다.
      </p>

      <div className="space-y-6">
        <section className="rounded-2xl border border-zinc-200 bg-zinc-50 p-5">
          <div className="mb-4">
            <h2 className="text-sm font-bold text-zinc-900">🤖 AI 모델 API 키</h2>
            <p className="text-xs text-zinc-500">
              본문 생성에는 AI 글쓰기 화면에서 고른 플랫폼(OpenAI·Anthropic·Gemini)의 키가, 이미지
              생성에는 Gemini 키가, &quot;글감 수집&quot;에는 Perplexity 키가 쓰입니다. 등록해야 해당 기능이
              동작합니다.
            </p>
          </div>
          <MyKeySection />
          <div className="mt-3">
            <Link className="max-sm:min-h-[44px] max-sm:items-center inline-flex rounded-lg bg-zinc-900 px-4 py-2 text-sm font-semibold text-white" href="/admin/distribution/connections#cn-keys">
              공용 AI 키 설정 열기
            </Link>
          </div>
        </section>

        {EXTENSION_ENABLED && <ExtensionSettings />}

        <ImageStorageNotice />

        <section className="rounded-2xl border border-zinc-200 bg-zinc-50 p-5">
          <div className="mb-4">
            <h2 className="text-sm font-bold text-zinc-900">📖 연동 매뉴얼</h2>
            <p className="text-xs text-zinc-500">
              이 프로그램에서 사용하는 API 키 발급 방법을 팝업창으로 열어 옆에 두고 그대로 따라 할
              수 있습니다.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {GUIDE_LINKS.map((guide) => (
              <GuideLinkButton key={guide.guideId} guideId={guide.guideId} label={guide.label} />
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
