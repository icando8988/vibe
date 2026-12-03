import type { Metadata } from "next";
import { AutomationPreparing } from "../preparing";

export const metadata: Metadata = { title: "인스타 자동화", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function Page() {
  return <AutomationPreparing title="인스타 자동화" needs={["OpenAI API 키", "Instagram 앱 ID와 시크릿 코드", "Instagram 계정 연결"]} />;
}
