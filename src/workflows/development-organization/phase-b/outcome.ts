import { codexSpecialistFailureReasons } from "@/application/specialist/analysis/index.js";
import { Send } from "@langchain/langgraph";
import type {
  WorkflowTermination,
  AcceptanceStatus,
  GoalStatus,
} from "../contracts/organization-outcome.js";
import type { PhaseBState } from "./state.js";

export type PhaseBOutcome = {
  termination: WorkflowTermination;
  goalStatus: GoalStatus;
  acceptance: AcceptanceStatus;
  handoff?: NonNullable<PhaseBState["handoffResult"]>["status"];
  execution?: NonNullable<PhaseBState["assignmentExecutionResult"]>["status"];
  review?: NonNullable<PhaseBState["resultReview"]>["status"];
  runtimeFailures?: { assignmentId: string; stage: string; reason: string }[];
  finalResult?: PhaseBState["finalResult"];
  executiveReport?: PhaseBState["executiveReport"];
  finalReviewResult?: PhaseBState["finalReviewResult"];
  finalReviewInput?: PhaseBState["finalReviewInput"];
};

const stages = {
  "run-work-decomposition": "workDecompositionResult",
  "plan-assignments": "assignmentPlanResult",
  "execute-assignment-plan": "assignmentExecutionResult",
  "integrate-work-items": "finalResult",
  "run-result-review": "resultReview",
  "run-ceo-evaluation": "ceoEvaluation",
  "build-executive-report": "executiveReport",
  "prepare-final-review": "finalReviewResult",
  "human-final-review": "finalReviewResult",
  "finalize-final-review": "finalReviewResult",
} as const;

function summarizePhaseB(
  state: PhaseBState,
  termination: PhaseBOutcome["termination"]
): PhaseBOutcome {
  const acceptance = state.finalReviewResult?.status;
  return {
    termination,
    acceptance:
      acceptance === "accepted" ||
      acceptance === "rejected" ||
      acceptance === "deferred"
        ? acceptance
        : "unresolved",
    goalStatus:
      state.resultReview?.status === "unsatisfied"
        ? "unsatisfied"
        : state.resultReview?.status === "satisfied" &&
            !state.resultReview.failure &&
            state.executiveReport?.status === "reported" &&
            state.executiveReport.facts.canComplete
          ? "satisfied"
          : "undetermined",
    handoff: state.handoffResult?.status,
    execution: state.assignmentExecutionResult?.status,
    review: state.resultReview?.status,
    runtimeFailures:
      state.assignmentExecutionResult &&
      "results" in state.assignmentExecutionResult
        ? state.assignmentExecutionResult.results.flatMap((result) => {
            if (result.status !== "failed") return [];
            const reason = codexSpecialistFailureReasons.find(
              (code) => code === result.reason
            );
            return reason
              ? [
                  {
                    assignmentId: result.assignmentId,
                    stage: result.failure,
                    reason,
                  },
                ]
              : [];
          })
        : undefined,
    finalResult: state.finalResult,
    executiveReport: state.executiveReport,
    finalReviewResult: state.finalReviewResult,
    finalReviewInput: state.finalReviewInput,
  };
}

export function finishPhaseB(
  stage: keyof typeof stages | "integrate-assignments",
  state: PhaseBState
) {
  const reportedStage =
    stage === "run-work-decomposition" &&
    state.handoffResult?.status === "denied"
      ? "verify-handoff"
      : stage === "prepare-final-review" &&
          state.executiveReport?.status === "blocked"
        ? "build-executive-report"
        : stage === "finalize-final-review"
          ? "human-final-review"
          : stage;
  const result =
    reportedStage === "verify-handoff"
      ? state.handoffResult
      : reportedStage === "integrate-assignments"
        ? (state.workItemResults?.find((item) => item.status === "failed") ??
          state.workItemResults?.[0])
        : state[stages[reportedStage]];
  const status = result?.status;
  const finished =
    status &&
    [
      "accepted",
      "proposed",
      "prepared",
      "execution-completed",
      "read-integrated",
      "write-integrated",
      "reported",
      "evaluated",
    ].includes(status);
  const termination: PhaseBOutcome["termination"] = {
    stage: reportedStage,
    status: finished
      ? "finished"
      : status === "rejected" || status === "deferred" || status === "failed"
        ? status
        : "blocked",
  };
  if (result && "reason" in result) termination.reason = result.reason;
  else if (result && "failure" in result && result.failure)
    termination.reason = String(result.failure);
  else if (termination.status === "blocked")
    termination.reason = "Phase B ended without a final Human decision.";
  return new Send("finish-phase-b", {
    phaseOutcome: summarizePhaseB(state, termination),
  });
}

export function failedPhaseB(state?: PhaseBState): PhaseBOutcome {
  const termination = {
    stage: "phase-b",
    status: "failed" as const,
    reason: "Phase B execution failed unexpectedly.",
  };
  return state
    ? summarizePhaseB(state, termination)
    : {
        termination,
        acceptance: "unresolved",
        goalStatus: "undetermined",
      };
}
