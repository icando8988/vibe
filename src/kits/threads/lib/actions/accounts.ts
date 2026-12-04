"use server";

import { redirect } from "next/navigation";
import { requireProgramAccess } from "@/kits/threads/lib/access";

export async function connectThreadsAccountAction() {
  await requireProgramAccess();
  redirect("/admin/distribution/connections/threads");
}

export async function connectThreadsAccountNewCallbackAction() {
  await connectThreadsAccountAction();
}

export async function disconnectThreadsAccountAction() {
  await requireProgramAccess();
  redirect("/admin/distribution/connections/threads");
}
