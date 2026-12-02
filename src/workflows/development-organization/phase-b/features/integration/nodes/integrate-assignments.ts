import {
  integrateAssignmentResults,
  type AssignmentIntegrationOutput,
} from "@/application/integration/assignment/index.js";
import type { PhaseBNodeInput, PhaseBNodeOutput } from "../../../data-flow.js";

export async function integrateAssignments({
  handoff,
  assignmentExecutionResult,
  workItemResults: prior,
}: PhaseBNodeInput<"integrate-assignments">): Promise<
  PhaseBNodeOutput<"integrate-assignments">
> {
  if (
    !assignmentExecutionResult ||
    !("workItemExecutionStatuses" in assignmentExecutionResult)
  )
    return {};
  const { planId, workItemExecutionStatuses } = assignmentExecutionResult;
  const workItemResults: AssignmentIntegrationOutput[] = [...(prior ?? [])];
  const processed = new Set(
    workItemResults.map(({ workItemId }) => workItemId)
  );
  for (const { workItemId, status } of workItemExecutionStatuses) {
    if (status === "execution-completed" && !processed.has(workItemId))
      workItemResults.push(
        await integrateAssignmentResults({ handoff, planId, workItemId })
      );
  }
  return { workItemResults };
}
