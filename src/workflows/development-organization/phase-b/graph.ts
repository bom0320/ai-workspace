import type { CeoEvaluationAgent } from "@/application/management/evaluation/ceo-evaluation/index.js";
import { createRunCeoEvaluationNode } from "./features/evaluation/nodes/run-ceo-evaluation.js";
import {
  reviewSharePathsSchema,
  type ResultReviewAgent,
} from "@/application/management/evaluation/result-review/index.js";
import { createRunResultReviewNode } from "./features/evaluation/nodes/run-result-review.js";
import { END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import type { RunWorkDecompositionOptions } from "@/application/management/work-decomposition/index.js";
import type { AssignmentPlanAgent } from "@/application/management/allocation/execution-assignment/index.js";
import type { AssignmentExecutionOptions } from "./features/execution/coordination/work-item/coordinate-work-item-executions.js";
import { createPlanAssignmentsNode } from "./features/assignment-planning/nodes/plan-assignments.js";
import { createExecuteAssignmentPlanNode } from "./features/execution/nodes/execute-assignment-plan.js";
import {
  createSelectWorkItemsNode,
  type SelectWorkItemIds,
} from "./features/work-decomposition/nodes/select-work-items.js";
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
  selectWorkItemIds: z
    .custom<SelectWorkItemIds>((value) => typeof value === "function")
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
      contexts: z.custom<AssignmentExecutionOptions["contexts"]>(
        (value) =>
          typeof value === "object" && value !== null && !Array.isArray(value)
      ),
      maxConcurrentRuns: z.number().optional(),
    })
    .optional(),
});

export type PhaseBGraphOptions = z.infer<typeof phaseBGraphOptionsSchema>;

export function createPhaseBGraph(options: PhaseBGraphOptions = {}) {
  const parsed = phaseBGraphOptionsSchema.safeParse(options);
  if (!parsed.success)
    throw new Error(
      "Unsupported Phase B Graph options. Use Work Decomposition, Work Item selection, and Assignment Planning or Execution options."
    );
  const {
    workDecomposition = {},
    selectWorkItemIds,
    assignmentPlanning,
    assignmentExecution,
    assignmentIntegration,
    workItemIntegration,
    resultReview,
    ceoEvaluation,
  } = parsed.data;

  if (assignmentPlanning && !selectWorkItemIds)
    throw new Error("Assignment Planning requires Work Item selection.");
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

  const afterResults = resultReview ? "run-result-review" : END;
  return new StateGraph({ state: phaseBState, input: phaseBInput })
    .addNode(
      "run-work-decomposition",
      createRunWorkDecompositionNode(workDecomposition)
    )
    .addNode("select-work-items", createSelectWorkItemsNode(selectWorkItemIds))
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
    .addEdge(START, "run-work-decomposition")
    .addConditionalEdges(
      "run-work-decomposition",
      (state) =>
        selectWorkItemIds &&
        state.handoffResult?.status === "accepted" &&
        state.workDecompositionResult?.status === "proposed"
          ? "select-work-items"
          : END,
      ["select-work-items", END]
    )
    .addConditionalEdges(
      "select-work-items",
      (state) =>
        assignmentPlanning && state.selectedWorkItemIds?.length
          ? "plan-assignments"
          : END,
      ["plan-assignments", END]
    )
    .addConditionalEdges(
      "plan-assignments",
      (state) =>
        assignmentExecution && state.assignmentPlanResult?.status === "prepared"
          ? "execute-assignment-plan"
          : END,
      ["execute-assignment-plan", END]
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
            : afterResults;
      },
      [
        "integrate-assignments",
        "integrate-work-items",
        "run-result-review",
        END,
      ]
    )
    .addConditionalEdges(
      "integrate-assignments",
      () => (workItemIntegration ? "integrate-work-items" : afterResults),
      ["integrate-work-items", "run-result-review", END]
    )
    .addEdge("integrate-work-items", afterResults)
    .addConditionalEdges(
      "run-result-review",
      () => (ceoEvaluation ? "run-ceo-evaluation" : END),
      ["run-ceo-evaluation", END]
    )
    .addEdge("run-ceo-evaluation", END)
    .compile()
    .withConfig({ recursionLimit: Number.MAX_SAFE_INTEGER });
}
