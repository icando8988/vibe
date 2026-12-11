import Link from "next/link";
import { requireProgramAccess } from "@/kits/wp/lib/access";

export default async function GuidePage() {
  await requireProgramAccess();
  return (
    <section className="lp-card space-y-3">
      <h1 className="text-3xl font-black">워드프레스 자동화 사용 안내</h1>
      <ol className="list-decimal space-y-2 pl-5">
        <li><Link href="/admin/publish/settings">발행 허브 연결 설정</Link>에서 워드프레스 주소, 사용자 이름, 응용 프로그램 비밀번호를 저장합니다.</li>
        <li><Link href="/admin/automation/wp/write">원고 만들기</Link>에서 원고를 만들고 제목과 본문, 사진을 확인합니다.</li>
        <li>원고 편집에서 초안 전송, 바로 발행, 예약 중 원하는 작업을 선택합니다. 같은 글을 발행 허브에서 이미 보냈다면 워드프레스에 올라간 글을 이어서 편집합니다.</li>
      </ol>
    </section>
  );
}
