import type { Metadata } from "next";
import type { SearchParams } from "../_load";
import { TaskTab } from "../_task-tab";

export const metadata: Metadata = { title: "개발승인 대기중" };
export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  return <TaskTab tab="approval" searchParams={searchParams} />;
}
