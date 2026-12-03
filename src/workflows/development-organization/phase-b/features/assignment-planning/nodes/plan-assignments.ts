import {
  createAssignmentPlan,
  type AssignmentPlanAgent,
} from "@/application/management/allocation/execution-assignment/index.js";
import type { PhaseBNodeInput, PhaseBNodeOutput } from "../../../data-flow.js";

export function createPlanAssignmentsNode(agent?: true | AssignmentPlanAgent) {
  return async (
    state: PhaseBNodeInput<"plan-assignments">
  ): Promise<PhaseBNodeOutput<"plan-assignments">> => {
    const {
      handoff,
      handoffResult,
      workDecompositionResult,
      selectedWorkItemIds,
    } = state;
    if (
      !agent ||
      handoffResult?.status !== "accepted" ||
      workDecompositionResult?.status !== "proposed" ||
      !selectedWorkItemIds?.length
    )
      return {};

    const input = {
      handoff,
      proposal: workDecompositionResult,
      selectedWorkItemIds,
    };
    const assignmentPlanResult = await createAssignmentPlan(
      input,
      agent === true ? undefined : agent
    );
    return { assignmentPlanResult };
  };
}
