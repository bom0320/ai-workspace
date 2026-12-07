import { getStaffingSystemPolicy } from "@/application/governance/index.js";
import {
  assessAnalysis,
  type AssessmentAgent,
} from "@/application/management/decision-support/analysis-review/index.js";
import { assertCurrentAnalysis } from "@/application/governance/records/analysis/analysis-provenance.js";
import type {
  PhaseANodeInput,
  PhaseANodeOutput,
} from "../../../../data-flow.js";
import { approveRefinementProposal } from "@/application/governance/approval/staffing/flow/approve-staffing-proposal.js";
import { prepareAnalysisRefinement } from "@/application/governance/records/analysis/prepare-analysis-refinement.js";
import {
  beginBatch,
  refinementApproval,
  refinementBasis,
} from "../refinement-state.js";

export async function prepareRefinementNode(
  state: PhaseANodeInput<"prepare-refinement">,
  delegatedOnly: boolean,
  agent?: AssessmentAgent
): Promise<PhaseANodeOutput<"prepare-refinement">> {
  const denied = (reason: string): PhaseANodeOutput<"prepare-refinement"> => ({
    analysisRefinement: { status: "denied", reason },
  });
  try {
    if (
      state.analysisAssessment?.status !== "refinement-required" ||
      state.approvalResult?.status !== "approved"
    )
      throw new Error("Missing verified Assessment or initial Scope.");
    const { id: scopeId, snapshot } = state.approvalResult.scope;
    let basis = refinementBasis(state);
    const prepare = () =>
      prepareAnalysisRefinement(
        scopeId,
        basis.context,
        basis.invocationIds,
        basis.assessment
      );
    let result = prepare();
    let revisedProposal = false;
    if (result.status === "proposal-required") {
      const approval = approveRefinementProposal(result.proposal, basis);
      if (!delegatedOnly || approval.status !== "approval-required")
        return refinementApproval(result.proposal, approval);

      // The proposal passed current policy and provenance validation but
      // requires direct approval. Allow one Revision of the Refinement Proposal.
      const policy = getStaffingSystemPolicy(snapshot.repositoryRoot, true);
      if (policy.status !== "ready" || !policy.assignmentConstraints)
        return denied("Refinement requires a current Human Delegation.");
      const limits = assertCurrentAnalysis(
        scopeId,
        basis.context,
        basis.invocationIds
      );
      const assessment = await assessAnalysis(basis.context, limits, agent, {
        delegatedRefinement: policy.assignmentConstraints,
        previousAssessment: basis.assessment,
        revisionReason:
          "The previous Refinement Proposal exceeded the delegation. Address the existing gap using covered analysis or report that it is blocked.",
      });
      if (assessment.status !== "refinement-required")
        return denied(
          "The unresolved analysis gap could not be addressed within the current Human Delegation."
        );
      basis = { ...basis, assessment };
      revisedProposal = true;
      result = prepare();
      if (result.status === "proposal-required") {
        const approval = approveRefinementProposal(result.proposal, basis);
        if (approval.status === "approval-required")
          return denied(
            "Refinement exceeds the current Human Delegation. Direct approval is disabled."
          );
        return {
          ...refinementApproval(result.proposal, approval),
          analysisAssessment: assessment,
        };
      }
    }
    const assignments = result.round.requests.map(({ assignmentId }) => {
      const match = state.analysisRepresentatives?.find(
        ({ assignment }) => assignment.assignmentId === assignmentId
      );
      if (!match) throw new Error("Missing approved Assignment.");
      return match.assignment;
    });
    return {
      ...beginBatch(result.round, assignments),
      ...(revisedProposal && { analysisAssessment: basis.assessment }),
    };
  } catch {
    return {
      analysisRefinement: {
        status: "denied",
        reason:
          "Refinement scope, provenance, freshness or analysis limits could not be verified.",
      },
    };
  }
}
