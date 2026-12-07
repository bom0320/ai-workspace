import { getStaffingSystemPolicy } from "@/application/governance/index.js";
import type {
  PhaseANodeInput,
  PhaseANodeOutput,
} from "../../../../data-flow.js";
import {
  assessAnalysis,
  type AssessmentAgent,
} from "@/application/management/decision-support/analysis-review/index.js";
import { assertCurrentAnalysis } from "@/application/governance/records/analysis/analysis-provenance.js";

export function assessmentBasis(
  state: Pick<
    PhaseANodeInput<"assess-analysis">,
    | "specialistDecisionsResult"
    | "decisionComparisonResult"
    | "specialistComparisonContext"
    | "synthesisAssignments"
  >
) {
  const {
    specialistDecisionsResult,
    decisionComparisonResult,
    specialistComparisonContext,
    synthesisAssignments,
  } = state;
  if (
    specialistDecisionsResult?.status !== "completed" ||
    !decisionComparisonResult ||
    decisionComparisonResult.status === "failed" ||
    !specialistComparisonContext ||
    !synthesisAssignments
  )
    throw new Error("Assessment requires completed analysis.");
  return {
    ...specialistComparisonContext,
    assignments: synthesisAssignments,
    decisions: specialistDecisionsResult.decisions,
    comparison: decisionComparisonResult,
  };
}

export function createAssessAnalysisNode(
  agent?: AssessmentAgent,
  delegatedOnly = false
) {
  return async (
    state: PhaseANodeInput<"assess-analysis">
  ): Promise<PhaseANodeOutput<"assess-analysis">> => {
    try {
      const basis = assessmentBasis(state);
      if (state.approvalResult?.status !== "approved")
        throw new Error("Missing initial Scope.");
      const limits = assertCurrentAnalysis(
        state.approvalResult.scope.id,
        basis,
        (state.analysisRepresentatives ?? []).map(
          ({ invocationId }) => invocationId
        )
      );
      const policy = delegatedOnly
        ? getStaffingSystemPolicy(
            state.approvalResult.scope.snapshot.repositoryRoot,
            true
          )
        : undefined;
      if (policy?.status === "denied")
        return {
          analysisAssessment: { status: "blocked", reason: policy.reason },
          analysisRefinement: undefined,
        };
      return {
        analysisAssessment: await assessAnalysis(
          basis,
          limits,
          agent,
          policy?.status === "ready"
            ? { delegatedRefinement: policy.assignmentConstraints }
            : undefined
        ),
        analysisRefinement: undefined,
      };
    } catch {
      return {
        analysisAssessment: {
          status: "blocked",
          reason: "Current analysis provenance could not be verified.",
        },
        analysisRefinement: undefined,
      };
    }
  };
}
