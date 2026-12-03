import type { Metadata } from "next";
import { AutomationPreparing } from "../preparing";

export const metadata: Metadata = { title: "블로그 자동화", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function Page() {
  return <AutomationPreparing title="블로그 자동화" needs={["OpenAI API 키", "블로그 확장 연결"]} />;
}
