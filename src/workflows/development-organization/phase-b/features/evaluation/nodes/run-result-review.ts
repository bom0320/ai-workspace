import {
  runResultReview,
  type ResultReviewAgent,
} from "@/application/management/evaluation/result-review/index.js";
import type { PhaseBNodeInput, PhaseBNodeOutput } from "../../../data-flow.js";

export function createRunResultReviewNode(
  options?:
    | true
    | {
        sharePaths?: string[];
        agent?: ResultReviewAgent;
      }
) {
  const settings = options === true ? undefined : options;
  const sharePaths = settings?.sharePaths?.slice();
  return async ({
    handoff,
    assignmentPlanResult,
    assignmentExecutionResult,
    workItemResults,
    finalResult,
  }: PhaseBNodeInput<"run-result-review">): Promise<
    PhaseBNodeOutput<"run-result-review">
  > => {
    if (!options || assignmentPlanResult?.status !== "prepared") return {};
    const execution =
      assignmentExecutionResult && "results" in assignmentExecutionResult
        ? assignmentExecutionResult.results
        : [];
    const executionStatuses = execution.flatMap((output) =>
      output.status === "failed" || output.status === "denied"
        ? [
            {
              assignmentId: output.assignmentId,
              status: output.status,
              failure: output.failure,
              reason: "reason" in output ? output.reason : undefined,
            },
          ]
        : []
    );
    const pending =
      assignmentExecutionResult &&
      "pendingAssignments" in assignmentExecutionResult
        ? {
            pendingAssignments: assignmentExecutionResult.pendingAssignments,
            pendingWorkItems: assignmentExecutionResult.pendingWorkItems,
          }
        : {};
    return {
      resultReview: await runResultReview(
        {
          handoff,
          planId: assignmentPlanResult.plan.id,
          sharePaths,
          executionStatuses,
          ...pending,
          workItemResults,
          finalResult,
        },
        settings?.agent
      ),
    };
  };
}
