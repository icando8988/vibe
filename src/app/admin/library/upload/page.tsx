import type { Metadata } from "next";
import Link from "next/link";
import { PageMain } from "../../../_components/page-main";
import { libraryGate } from "@/components/library/gate";
import { LibraryUploadForm } from "@/components/library/upload-form";

export const metadata: Metadata = { title: "파일 올리기 — 자료실", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** 자료실 파일 올리기(띠 없음: 상단 메뉴 첫 화면이 아님). 실제 올리기는 Backend 서명 주소로 브라우저가 직접 보낸다. */
export default async function LibraryUploadPage() {
  const gate = await libraryGate("파일 올리기", "/admin/library/upload", false);
  if (gate) return gate;
  return (
    <PageMain title="파일 올리기" adminWords>
      <p className="ds-lib-crumb"><Link className="ds-text-link" href="/admin/library">자료실</Link> <span aria-hidden="true">›</span> 파일 올리기</p>
      <LibraryUploadForm />
    </PageMain>
  );
}
