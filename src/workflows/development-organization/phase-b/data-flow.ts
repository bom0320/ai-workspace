import type { PhaseBState } from "./state.js";

export const phaseBDataFlow = {
  "finish-phase-b": { input: ["phaseOutcome"], output: ["phaseOutcome"] },
  "run-work-decomposition": {
    input: ["handoff"],
    output: [
      "phaseOutcome",
      "handoffResult",
      "workDecompositionResult",
      "assignmentPlanResult",
      "assignmentExecutionResult",
      "workItemResults",
      "finalResult",
      "resultReview",
      "ceoEvaluation",
      "executiveReport",
      "finalReviewInput",
      "finalReview",
      "finalReviewAction",
      "finalReviewResult",
    ],
  },
  "plan-assignments": {
    input: ["handoff", "handoffResult", "workDecompositionResult"],
    output: ["assignmentPlanResult"],
  },
  "execute-assignment-plan": {
    input: ["handoff", "handoffResult", "assignmentPlanResult"],
    output: ["assignmentExecutionResult"],
  },
  "integrate-assignments": {
    input: ["handoff", "assignmentExecutionResult"],
    output: ["workItemResults"],
  },
  "run-ceo-evaluation": {
    input: ["handoff", "assignmentPlanResult", "resultReview"],
    output: ["ceoEvaluation"],
  },
  "build-executive-report": {
    input: ["handoff", "assignmentPlanResult", "resultReview", "ceoEvaluation"],
    output: ["executiveReport", "finalReviewInput"],
  },
  "prepare-final-review": {
    input: ["finalReviewInput"],
    output: ["finalReview", "finalReviewResult"],
  },
  "human-final-review": {
    input: ["finalReview"],
    output: ["finalReviewAction", "finalReviewResult"],
  },
  "finalize-final-review": {
    input: ["finalReviewInput", "finalReviewAction"],
    output: ["finalReviewResult"],
  },
  "run-result-review": {
    input: [
      "handoff",
      "assignmentPlanResult",
      "assignmentExecutionResult",
      "workItemResults",
      "finalResult",
    ],
    output: ["resultReview"],
  },
  "integrate-work-items": {
    input: ["handoff", "assignmentPlanResult", "workItemResults"],
    output: ["finalResult"],
  },
} as const satisfies Record<
  string,
  {
    input: readonly (keyof PhaseBState)[];
    output: readonly (keyof PhaseBState)[];
  }
>;

type PhaseBDataFlow = typeof phaseBDataFlow;

export type PhaseBNodeInput<Node extends keyof PhaseBDataFlow> = Pick<
  PhaseBState,
  PhaseBDataFlow[Node]["input"][number]
>;

export type PhaseBNodeOutput<Node extends keyof PhaseBDataFlow> = Partial<
  Pick<PhaseBState, PhaseBDataFlow[Node]["output"][number]>
>;
