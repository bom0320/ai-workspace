import type {
  PhaseANodeInput,
  PhaseANodeOutput,
} from "../../../../data-flow.js";
import { approveStaffingProposal } from "@/application/governance/index.js";
import { staffingApprovalEvaluationSchema } from "../../../../state.js";

export function evaluateStaffingApproval(
  state: PhaseANodeInput<"evaluate-staffing-approval">,
  delegatedOnly: boolean
): PhaseANodeOutput<"evaluate-staffing-approval"> {
  // 1. Require a Proposed Staffing Result
  if (state.staffingResult?.status !== "proposed")
    throw new Error("Approval evaluation requires a Staffing Proposal.");

  // 2. Evaluate the Original Proposal
  // Governance alone issues Scope or requests a bound Human confirmation.
  // Only an explicitly enabled direct path can request the receipt.
  const result = approveStaffingProposal(state.staffingResult.proposal);

  if (delegatedOnly && result.status === "approval-required")
    return {
      approvalResult: {
        status: "denied",
        reason:
          "Staffing is outside the current Human Delegation. Direct approval is disabled.",
      },
    };

  // 3. Return Approval Evaluation Result
  const approval = staffingApprovalEvaluationSchema.safeParse(result);
  return {
    approvalResult: approval.success
      ? approval.data
      : { status: "denied", reason: "Unexpected Staffing approval result." },
  };
}
