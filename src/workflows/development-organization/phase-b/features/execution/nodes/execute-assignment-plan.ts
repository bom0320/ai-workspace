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
    const {
      handoff,
      handoffResult,
      assignmentPlanResult,
      selectedWorkItemIds,
    } = state;
    if (
      !configured ||
      !selectedWorkItemIds?.length ||
      handoffResult?.status !== "accepted" ||
      assignmentPlanResult?.status !== "prepared"
    )
      return {};
    const input = {
      handoff,
      plan: assignmentPlanResult.plan,
      selectedWorkItemIds,
    };
    const assignmentExecutionResult = await coordinateWorkItemExecutions(
      input,
      configured
    );
    return { assignmentExecutionResult };
  };
}
