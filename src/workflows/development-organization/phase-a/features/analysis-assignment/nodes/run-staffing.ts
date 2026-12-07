import { governanceDigest } from "@/services/governance-records/index.js";
import { getStaffingSystemPolicy } from "@/application/governance/index.js";
import type { PhaseANodeInput, PhaseANodeOutput } from "../../../data-flow.js";
import {
  runStaffing,
  type RunStaffingOptions,
} from "@/application/management/allocation/analysis-assignment/index.js";

export type StaffingExecutionOptions = Partial<
  Pick<RunStaffingOptions, "maxRounds" | "timeoutMs" | "agent">
>;

// Execution dependencies stay outside serializable State.
export function createRunStaffingNode(
  options: StaffingExecutionOptions = {},
  delegatedOnly = false
) {
  const { maxRounds = 4, timeoutMs, agent } = options;
  return async (
    state: PhaseANodeInput<"run-staffing">
  ): Promise<PhaseANodeOutput<"run-staffing">> => {
    // 1. Require a Ready System Policy
    if (state.policyLookup?.status !== "ready")
      throw new Error("Staffing requires a ready System Policy lookup.");

    // 2. Run CEO Staffing
    // The Application preserves Human constraints and owns Proposal finalization.
    const policy = state.policyLookup;
    const staffingResult = await runStaffing({
      ...(delegatedOnly && {
        checkDelegation: () => {
          const latest = getStaffingSystemPolicy(
            policy.configuration.repositoryRoot,
            true
          );
          return (
            !!policy.assignmentConstraints &&
            latest.status === "ready" &&
            governanceDigest(latest) === governanceDigest(policy)
          );
        },
      }),
      goal: state.goal,
      systemPolicy: state.policyLookup.configuration,
      ...(state.policyLookup.assignmentConstraints && {
        assignmentConstraints: state.policyLookup.assignmentConstraints,
      }),
      maxRounds,
      timeoutMs,
      agent,
    });

    // 3. Return Staffing Result
    return { staffingResult };
  };
}
