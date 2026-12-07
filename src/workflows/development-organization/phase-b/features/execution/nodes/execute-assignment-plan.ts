import type { PhaseBNodeInput, PhaseBNodeOutput } from "../../../data-flow.js";
import {
  coordinateWorkItemExecutions,
  type AssignmentExecutionOptions,
} from "../coordination/work-item/coordinate-work-item-executions.js";

export function createExecuteAssignmentPlanNode(
  options?: AssignmentExecutionOptions
) {
  const configured = options && structuredClone(options);
  return async (
    state: PhaseBNodeInput<"execute-assignment-plan">
  ): Promise<PhaseBNodeOutput<"execute-assignment-plan">> => {
    const { handoff, handoffResult, assignmentPlanResult } = state;
    if (
      !configured ||
      handoffResult?.status !== "accepted" ||
      assignmentPlanResult?.status !== "prepared"
    )
      return {};
    const input = {
      handoff,
      plan: assignmentPlanResult.plan,
    };
    const assignmentExecutionResult = await coordinateWorkItemExecutions(
      input,
      configured
    );
    return { assignmentExecutionResult };
  };
}
