import type { PhaseAState } from "./phase-a/index.js";
import type { PhaseBState } from "./phase-b/index.js";
import type { OrganizationOutcome } from "./contracts/organization-outcome.js";

type Termination = OrganizationOutcome["termination"];

export function phaseATermination(state: PhaseAState): Termination {
  const completion = state.phaseACompletion;
  if (completion && completion.status !== "completed")
    return {
      stage: state.directionReview
        ? "human-direction-review"
        : "run-ceo-synthesis",
      status: completion.status === "rejected" ? "rejected" : "blocked",
      reason: completion.reason,
    };
  const direction = state.directionGovernanceResult;
  if (direction) {
    if (direction.status === "rejected")
      return { stage: "human-direction-review", status: "rejected" };
    return {
      stage: "human-direction-review",
      status: "blocked",
      reason: "Joint direction and execution approval was not completed.",
    };
  }
  const stages = [
    ["run-ceo-synthesis", state.synthesisResult],
    ["prepare-refinement", state.analysisRefinement],
    ["assess-analysis", state.analysisAssessment],
    ["compare-specialist-decisions", state.decisionComparisonResult],
    ["execute-next-specialist", state.specialistDecisionsResult],
    ["evaluate-staffing-approval", state.approvalResult],
    ["run-staffing", state.staffingResult],
    ["load-system-policy", state.policyLookup],
  ] as const;
  const stopped = stages.find(([, result]) => result !== undefined);
  const result = stopped?.[1];
  return {
    stage: stopped?.[0] ?? "phase-a",
    status: result?.status === "failed" ? "failed" : "blocked",
    reason:
      result && "reason" in result
        ? result.reason
        : "Phase A ended without a joint approval.",
  };
}

export function phaseBTermination(state: PhaseBState): Termination {
  const review = state.finalReviewResult;
  if (review && state.executiveReport?.status !== "blocked") {
    const status = review.status;
    return {
      stage: state.finalReview ? "human-final-review" : "prepare-final-review",
      status:
        status === "accepted"
          ? "finished"
          : status === "rejected" || status === "deferred"
            ? status
            : "blocked",
      ...("reason" in review && { reason: review.reason }),
    };
  }
  const stages = [
    ["build-executive-report", state.executiveReport],
    ["run-ceo-evaluation", state.ceoEvaluation],
    ["run-result-review", state.resultReview],
    ["integrate-work-items", state.finalResult],
    ["execute-assignment-plan", state.assignmentExecutionResult],
    ["plan-assignments", state.assignmentPlanResult],
    ["run-work-decomposition", state.workDecompositionResult],
    ["verify-handoff", state.handoffResult],
  ] as const;
  const stopped = stages.find(([, result]) => result !== undefined);
  const result = stopped?.[1];
  return {
    stage: stopped?.[0] ?? "phase-b",
    status: result?.status === "failed" ? "failed" : "blocked",
    reason:
      result && "reason" in result
        ? result.reason
        : result && "failure" in result && result.failure
          ? String(result.failure)
          : "Phase B ended without a final Human decision.",
  };
}
