import type { PhaseBState } from "./state.js";

export const phaseBDataFlow = {
  "run-work-decomposition": {
    input: ["handoff"],
    output: ["handoffResult", "workDecompositionResult"],
  },
  "select-work-items": {
    input: ["workDecompositionResult"],
    output: ["selectedWorkItemIds"],
  },
  "plan-assignments": {
    input: [
      "handoff",
      "handoffResult",
      "workDecompositionResult",
      "selectedWorkItemIds",
    ],
    output: ["assignmentPlanResult"],
  },
  "execute-assignment-plan": {
    input: [
      "handoff",
      "handoffResult",
      "assignmentPlanResult",
      "selectedWorkItemIds",
    ],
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
