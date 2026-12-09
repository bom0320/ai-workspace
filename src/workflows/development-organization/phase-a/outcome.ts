import { Send } from "@langchain/langgraph";
import type { WorkflowTermination } from "../contracts/organization-outcome.js";
import type { PhaseAState } from "./state.js";

export type PhaseAOutcome = {
  termination: WorkflowTermination;
  completion?: PhaseAState["phaseACompletion"];
  staffingRounds?: number;
  analysisDecisions?: number;
  assessment?: NonNullable<PhaseAState["analysisAssessment"]>["status"];
  direction?: NonNullable<PhaseAState["directionGovernanceResult"]>["status"];
};

const stages = {
  "load-system-policy": "policyLookup",
  "run-staffing": "staffingResult",
  "evaluate-staffing-approval": "approvalResult",
  "preflight-specialist-decisions": "specialistDecisionsResult",
  "execute-next-specialist": "specialistDecisionsResult",
  "compare-specialist-decisions": "decisionComparisonResult",
  "assess-analysis": "analysisAssessment",
  "prepare-refinement": "analysisRefinement",
  "run-ceo-synthesis": "synthesisResult",
  "human-direction-review": "directionGovernanceResult",
  "finalize-direction-review": "directionGovernanceResult",
} as const;

function summarizePhaseA(
  state: PhaseAState,
  termination: PhaseAOutcome["termination"]
): PhaseAOutcome {
  return {
    termination,
    completion: state.phaseACompletion,
    staffingRounds: state.staffingResult?.rounds,
    analysisDecisions: state.collectedDecisions?.length,
    assessment: state.analysisAssessment?.status,
    direction: state.directionGovernanceResult?.status,
  };
}

export function finishPhaseA(stage: keyof typeof stages, state: PhaseAState) {
  const completion = state.phaseACompletion;
  const result = state[stages[stage]];
  const direction =
    stage === "finalize-direction-review" || stage === "human-direction-review";
  const termination: PhaseAOutcome["termination"] = {
    stage: direction ? "human-direction-review" : stage,
    status:
      completion?.status === "completed" ||
      (direction &&
        state.directionGovernanceResult?.status === "approved" &&
        !completion)
        ? "finished"
        : completion?.status === "rejected" ||
            (direction &&
              state.directionGovernanceResult?.status === "rejected")
          ? "rejected"
          : !completion && !direction && result?.status === "failed"
            ? "failed"
            : "blocked",
  };
  if (completion && completion.status !== "completed")
    termination.reason = completion.reason;
  else if (termination.status === "blocked" || termination.status === "failed")
    termination.reason = direction
      ? "Joint direction and execution approval was not completed."
      : result && "reason" in result
        ? result.reason
        : "Phase A ended without a joint approval.";
  return new Send("finish-phase-a", {
    phaseOutcome: summarizePhaseA(state, termination),
  });
}

export function failedPhaseA(state?: PhaseAState): PhaseAOutcome {
  const termination = {
    stage: "phase-a",
    status: "failed" as const,
    reason: "Phase A execution failed unexpectedly.",
  };
  return state ? summarizePhaseA(state, termination) : { termination };
}
