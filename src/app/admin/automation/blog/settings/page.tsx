"use client";

import Link from "next/link";
import { ExtensionSettings } from "@/app/admin/automation/blog/_components/settings/ExtensionSettings";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  return (
    <main className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <header>
        <h1 className="mb-2 text-2xl font-bold text-zinc-900">블로그 설정</h1>
        <p className="text-sm text-zinc-600">AI 키는 사이트 공용 설정에서 관리하며, 네이버 블로그 확장은 아래에서 연결합니다.</p>
      </header>
      <section className="rounded-2xl border border-zinc-200 bg-zinc-50 p-5">
        <h2 className="mb-2 text-sm font-bold text-zinc-900">AI API 키</h2>
        <p className="mb-4 text-sm text-zinc-600">운영자가 등록한 암호화 API 키를 블로그 자동화와 다른 승인된 기능에서 함께 사용합니다.</p>
        <Link className="inline-flex rounded-lg bg-zinc-900 px-4 py-2 text-sm font-semibold text-white" href="/admin/distribution/connections#cn-keys">
          공용 AI 키 설정 열기
        </Link>
      </section>
      <ExtensionSettings />
    </main>
  );
}
