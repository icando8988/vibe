import type { DevRequest, Task } from "./model";

export function canDecideApproval(request: DevRequest, task?: Task): boolean {
  return request.type === "approval" && request.status === "open" &&
    request.taskId === task?.id && task?.status === "awaiting_approval" && task.approval === "pending";
}

export function taskReadyForCli(task: Task, tasks: readonly Task[]): boolean {
  return task.status === "planned" && task.approval === "approved" &&
    task.dependsOn.every((id) => tasks.some((other) => other.id === id && other.status === "done"));
}

export function cliInbox(role: string, tasks: readonly Task[], requests: readonly DevRequest[]) {
  return [
    ...tasks
      .filter((task) => task.role === role && taskReadyForCli(task, tasks))
      .map((task) => ({ kind: "approved_task" as const, id: task.id, version: task.version, title: task.title })),
    ...requests
      .filter((request) => request.type !== "approval" && request.targetRole === role && request.status === "open")
      .map((request) => ({ kind: "request" as const, id: request.id, version: request.version, title: request.title })),
  ];
}
