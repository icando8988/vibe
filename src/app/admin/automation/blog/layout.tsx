import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { KitStartSlot } from "@/app/admin/publish/_source/kit-start-slot";
import BlogShell from "@/app/admin/automation/blog/_components/BlogShell";
import { APP_TITLE, brandTitle } from "@/app/admin/automation/blog/_lib/deployment";
import { requireProgramAccess } from "@/app/admin/automation/blog/_utils/access";
import "./globals.css";

const sans = localFont({ src: "./fonts/GeistVF.woff", variable: "--font-geist-sans", weight: "100 900" });

export const metadata: Metadata = {
  title: brandTitle(APP_TITLE),
  description: "블로그 글감 수집, AI 초안과 이미지 생성, 게시글 관리, 네이버 블로그 입력 확장 연결을 제공합니다.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function BlogAutomationLayout({ children }: { children: ReactNode }) {
  await requireProgramAccess();
  return (
    <div className={`${sans.variable} kit-blog`}>
      <BlogShell>
        {/* 공통 원문에서 시작(사이트 띠, 홈과 글 작성 화면에서만, 관리자만). 키트 화면은 그대로 */}
        <KitStartSlot channel="naver_blog" />
        {children}
      </BlogShell>
    </div>
  );
}
