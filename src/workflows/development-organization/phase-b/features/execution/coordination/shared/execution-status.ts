import type { AssignmentExecutionStatus } from "../work-item/coordinate-work-item-executions.js";
export function aggregateStatus(
  results: readonly { status: string }[],
  completed: boolean
): AssignmentExecutionStatus {
  if (results.some(({ status }) => status === "failed")) return "failed";
  if (results.some(({ status }) => status === "denied")) return "denied";
  return completed ? "execution-completed" : "pending";
}
