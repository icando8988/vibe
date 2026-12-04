"use server";
/**
 * HOME-08 훈련 기록 관리자 서버 액션(B2). 화면(page)은 Front 담당(F2)이다.
 * - 모든 액션은 useActionState용 (prev, formData) => TrainingFormState.
 * - 실패: 안내 코드·문제 칸·seq+1을 돌려준다(입력 원문은 담지 않는다).
 * - 성공: 관리자 화면과 홈을 다시 그리게 하고 /admin/training?notice=saved|unchanged 로 이동한다.
 * 양식 칸 이름과 규칙은 src/server/training/admin-core.ts의 parse*Form 주석이 기준이다.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  parseApproveForm,
  parseClearEntryForm,
  parseRejectForm,
  parseRepublishForm,
  parseSetEntryForm,
  parseStartDateForm,
  parseWithdrawForm,
  runTrainingWrite,
  trainingFailureState,
  TRAINING_RPC,
  type ParsedForm,
  type TrainingFormState,
} from "@/server/training/admin-core";
import { trainingAdminDeps } from "@/server/training/admin";

const ADMIN_PATH = "/admin/training";

async function run<P extends Record<string, unknown>>(
  fn: (typeof TRAINING_RPC)[keyof typeof TRAINING_RPC],
  parsed: ParsedForm<P>,
  prev: TrainingFormState,
): Promise<TrainingFormState> {
  const out = await runTrainingWrite(trainingAdminDeps, fn, parsed);
  if (out.status === "ok") {
    revalidatePath(ADMIN_PATH);
    revalidatePath("/");
    redirect(`${ADMIN_PATH}?notice=${out.changed ? "saved" : "unchanged"}`);
  }
  return trainingFailureState(out, prev);
}

export async function setTrainingEntryAction(prev: TrainingFormState, fd: FormData): Promise<TrainingFormState> {
  return run(TRAINING_RPC.setEntry, parseSetEntryForm(fd, new Date()), prev);
}
export async function clearTrainingEntryAction(prev: TrainingFormState, fd: FormData): Promise<TrainingFormState> {
  return run(TRAINING_RPC.clearEntry, parseClearEntryForm(fd), prev);
}
export async function setTrainingStartDateAction(prev: TrainingFormState, fd: FormData): Promise<TrainingFormState> {
  return run(TRAINING_RPC.setStartDate, parseStartDateForm(fd, new Date()), prev);
}
export async function approveTrainingSnapshotAction(prev: TrainingFormState, fd: FormData): Promise<TrainingFormState> {
  return run(TRAINING_RPC.approve, parseApproveForm(fd), prev);
}
export async function rejectTrainingSnapshotAction(prev: TrainingFormState, fd: FormData): Promise<TrainingFormState> {
  return run(TRAINING_RPC.reject, parseRejectForm(fd), prev);
}
export async function withdrawTrainingAction(prev: TrainingFormState, fd: FormData): Promise<TrainingFormState> {
  return run(TRAINING_RPC.withdraw, parseWithdrawForm(fd), prev);
}
export async function republishTrainingAction(prev: TrainingFormState, fd: FormData): Promise<TrainingFormState> {
  return run(TRAINING_RPC.republish, parseRepublishForm(fd), prev);
}
