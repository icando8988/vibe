"use server";

/**
 * 관리자 권한 요청 결정 서버 동작(BE-ADMIN-ROLE-APPROVAL-20261203).
 * 세션의 승인 관리자만 actor가 된다. 폼의 어떤 값도 actor로 쓰지 않는다. 자동 재전송 없음.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { decideRoleRequest } from "@/server/admin-roles/service";

export async function decideRoleRequestAction(formData: FormData): Promise<void> {
  const notice = await decideRoleRequest(formData);
  revalidatePath("/admin/roles");
  redirect(`/admin/roles?notice=${notice}`);
}
