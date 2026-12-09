import { finishPhaseB } from "./outcome.js";
import { prepareFinalReviewNode } from "./features/governance/nodes/final-review/prepare-final-review.js";
import { humanFinalReview } from "./features/governance/nodes/final-review/human-final-review.js";
import {
  createFinalizeFinalReviewNode,
  type ConfirmFinalReview,
} from "./features/governance/nodes/final-review/finalize-final-review.js";
import { createBuildExecutiveReportNode } from "./features/reporting/nodes/build-executive-report.js";
import type { CeoEvaluationAgent } from "@/application/management/evaluation/ceo-evaluation/index.js";
import { createRunCeoEvaluationNode } from "./features/evaluation/nodes/run-ceo-evaluation.js";
import {
  reviewSharePathsSchema,
  type ResultReviewAgent,
} from "@/application/management/evaluation/result-review/index.js";
import { createRunResultReviewNode } from "./features/evaluation/nodes/run-result-review.js";
import { END, START, StateGraph, MemorySaver } from "@langchain/langgraph";
import { z } from "zod";
import type { RunWorkDecompositionOptions } from "@/application/management/work-decomposition/index.js";
import type { AssignmentPlanAgent } from "@/application/management/allocation/execution-assignment/index.js";
import { createPlanAssignmentsNode } from "./features/assignment-planning/nodes/plan-assignments.js";
import { createExecuteAssignmentPlanNode } from "./features/execution/nodes/execute-assignment-plan.js";
import { createRunWorkDecompositionNode } from "./features/work-decomposition/nodes/run-work-decomposition.js";
import { integrateAssignments } from "./features/integration/nodes/integrate-assignments.js";
import { integrateWorkItems } from "./features/integration/nodes/integrate-work-items.js";
import { phaseBInput, phaseBState } from "./state.js";

const phaseBGraphOptionsSchema = z.strictObject({
  workDecomposition: z
    .strictObject({
      agent: z
        .custom<NonNullable<RunWorkDecompositionOptions["agent"]>>(
          (value) => typeof value === "function"
        )
        .optional(),
      timeoutMs: z.number().optional(),
    })
    .optional(),
  ceoEvaluation: z
    .union([
      z.literal(true),
      z.strictObject({
        agent: z
          .custom<CeoEvaluationAgent>((value) => typeof value === "function")
          .optional(),
      }),
    ])
    .optional(),
  resultReview: z
    .union([
      z.literal(true),
      z.strictObject({
        sharePaths: reviewSharePathsSchema.optional(),
        agent: z
          .custom<ResultReviewAgent>((value) => typeof value === "function")
          .optional(),
      }),
    ])
    .optional(),
  executiveReporting: z.boolean().optional(),
  finalReview: z
    .union([
      z.literal(true),
      z.strictObject({
        confirm: z
          .custom<ConfirmFinalReview>((value) => typeof value === "function")
          .optional(),
      }),
    ])
    .optional(),
  assignmentIntegration: z.boolean().optional(),
  workItemIntegration: z.boolean().optional(),
  assignmentPlanning: z
    .union([
      z.literal(true),
      z.custom<AssignmentPlanAgent>((value) => typeof value === "function"),
    ])
    .optional(),
  assignmentExecution: z
    .strictObject({
      maxConcurrentRuns: z.number().optional(),
    })
    .optional(),
});

export type PhaseBGraphOptions = z.infer<typeof phaseBGraphOptionsSchema>;

export function createPhaseBGraph(
  options: PhaseBGraphOptions = {},
  checkpoint: "standalone" | "inherit" = "standalone"
) {
  const parsed = phaseBGraphOptionsSchema.safeParse(options);
  if (!parsed.success)
    throw new Error(
      "Unsupported Phase B Graph options. Use Work Decomposition and Assignment Planning or Execution options."
    );
  const {
    workDecomposition = {},
    assignmentPlanning,
    assignmentExecution,
    assignmentIntegration,
    workItemIntegration,
    resultReview,
    ceoEvaluation,
    executiveReporting,
    finalReview,
  } = parsed.data;

  if (assignmentExecution && !assignmentPlanning)
    throw new Error("Assignment Execution requires Assignment Planning.");

  if (assignmentIntegration && !assignmentExecution)
    throw new Error("Assignment Integration requires Assignment Execution.");

  if (workItemIntegration && !assignmentIntegration)
    throw new Error("Work Item Integration requires Assignment Integration.");

  if (resultReview && !assignmentExecution)
    throw new Error("Result Review requires Assignment Execution.");

  if (ceoEvaluation && !resultReview)
    throw new Error("CEO Evaluation requires Result Review.");

  if (executiveReporting && !ceoEvaluation)
    throw new Error("Executive Reporting requires CEO Evaluation.");

  if (finalReview && !executiveReporting)
    throw new Error("Human Final Review requires Executive Reporting.");

  const decompose = createRunWorkDecompositionNode(workDecomposition);
  const afterResults = (
    stage:
      | "execute-assignment-plan"
      | "integrate-assignments"
      | "integrate-work-items",
    state: import("./state.js").PhaseBState
  ) =>
    resultReview ? ("run-result-review" as const) : finishPhaseB(stage, state);
  return new StateGraph({ state: phaseBState, input: phaseBInput })
    .addNode("run-work-decomposition", async (state) => ({
      ...(await decompose(state)),
      phaseOutcome: undefined,
    }))
    .addNode("plan-assignments", createPlanAssignmentsNode(assignmentPlanning))
    .addNode(
      "execute-assignment-plan",
      createExecuteAssignmentPlanNode(assignmentExecution)
    )
    .addNode("integrate-assignments", integrateAssignments)
    .addNode("integrate-work-items", integrateWorkItems)
    .addNode("run-result-review", createRunResultReviewNode(resultReview))
    .addNode(
      "run-ceo-evaluation",
      createRunCeoEvaluationNode(
        ceoEvaluation,
        typeof resultReview === "object" ? resultReview.sharePaths : undefined
      )
    )
    .addNode(
      "build-executive-report",
      createBuildExecutiveReportNode(
        typeof resultReview === "object" ? resultReview.sharePaths : undefined,
        !!finalReview
      )
    )
    .addNode("prepare-final-review", prepareFinalReviewNode)
    .addNode("human-final-review", humanFinalReview)
    .addNode(
      "finalize-final-review",
      createFinalizeFinalReviewNode(
        typeof finalReview === "object" ? finalReview.confirm : undefined
      )
    )
    .addNode("finish-phase-b", ({ phaseOutcome }) => ({ phaseOutcome }))
    .addEdge(START, "run-work-decomposition")
    .addEdge("finish-phase-b", END)
    .addConditionalEdges(
      "run-work-decomposition",
      (state) =>
        assignmentPlanning &&
        state.handoffResult?.status === "accepted" &&
        state.workDecompositionResult?.status === "proposed"
          ? "plan-assignments"
          : finishPhaseB("run-work-decomposition", state),
      ["plan-assignments", "finish-phase-b"]
    )
    .addConditionalEdges(
      "plan-assignments",
      (state) =>
        assignmentExecution && state.assignmentPlanResult?.status === "prepared"
          ? "execute-assignment-plan"
          : finishPhaseB("plan-assignments", state),
      ["execute-assignment-plan", "finish-phase-b"]
    )
    .addConditionalEdges(
      "execute-assignment-plan",
      (state) => {
        const result = state.assignmentExecutionResult;
        return assignmentIntegration &&
          result &&
          "workItemExecutionStatuses" in result &&
          result.workItemExecutionStatuses.some(
            ({ status }) => status === "execution-completed"
          )
          ? "integrate-assignments"
          : workItemIntegration
            ? "integrate-work-items"
            : afterResults("execute-assignment-plan", state);
      },
      [
        "integrate-assignments",
        "integrate-work-items",
        "run-result-review",
        "finish-phase-b",
      ]
    )
    .addConditionalEdges(
      "integrate-assignments",
      (state) =>
        workItemIntegration
          ? "integrate-work-items"
          : afterResults("integrate-assignments", state),
      ["integrate-work-items", "run-result-review", "finish-phase-b"]
    )
    .addConditionalEdges(
      "integrate-work-items",
      (state) => afterResults("integrate-work-items", state),
      ["run-result-review", "finish-phase-b"]
    )
    .addConditionalEdges(
      "run-result-review",
      (state) =>
        ceoEvaluation
          ? "run-ceo-evaluation"
          : finishPhaseB("run-result-review", state),
      ["run-ceo-evaluation", "finish-phase-b"]
    )
    .addConditionalEdges(
      "run-ceo-evaluation",
      (state) =>
        executiveReporting && state.ceoEvaluation
          ? "build-executive-report"
          : finishPhaseB("run-ceo-evaluation", state),
      ["build-executive-report", "finish-phase-b"]
    )
    .addConditionalEdges(
      "build-executive-report",
      (state) =>
        finalReview
          ? "prepare-final-review"
          : finishPhaseB("build-executive-report", state),
      ["prepare-final-review", "finish-phase-b"]
    )
    .addConditionalEdges(
      "prepare-final-review",
      (state) =>
        state.finalReview && !state.finalReviewResult
          ? "human-final-review"
          : finishPhaseB("prepare-final-review", state),
      ["human-final-review", "finish-phase-b"]
    )
    .addConditionalEdges(
      "human-final-review",
      (state) =>
        state.finalReviewAction && !state.finalReviewResult
          ? "finalize-final-review"
          : finishPhaseB("human-final-review", state),
      ["finalize-final-review", "finish-phase-b"]
    )
    .addConditionalEdges(
      "finalize-final-review",
      (state) => finishPhaseB("finalize-final-review", state),
      ["finish-phase-b"]
    )
    .compile(
      finalReview && checkpoint === "standalone"
        ? { checkpointer: new MemorySaver() }
        : undefined
    )
    .withConfig({ recursionLimit: Number.MAX_SAFE_INTEGER });
}
