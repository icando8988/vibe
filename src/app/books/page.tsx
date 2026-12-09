import type { Metadata } from "next";
import { BooksView } from "../../components/books-view";
import { listPublicBooks } from "@/server/books/public-service";

export const metadata: Metadata = { title: "책과 참여" };
// 공개 책 목록은 요청 때 읽는다(빌드 때 읽은 빈 목록으로 굳지 않게)
export const dynamic = "force-dynamic";

// BooksView가 자체 main#main-content와 h1, 빈 상태를 포함한다.
// FRONT-MEMBER-PARTICIPATION: 공개된 책이 있으면(Backend 공개 읽기 listPublicBooks) 빈 상태 대신 책 목록. 없거나 읽기 실패면 지금 화면 그대로.
// 목록에는 내 신청 수량이 필요 없어 회원 번호를 넘기지 않는다.
export default async function BooksPage() {
  const out = await listPublicBooks({ viewerId: null });
  const books = out.status === "ok" ? out.books.map((b) => ({ slug: b.slug, title: b.title, format: b.format })) : [];
  return <BooksView books={books} />;
}
