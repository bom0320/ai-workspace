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
    const executionStatuses = execution.flatMap(({ assignmentId, status }) =>
      status === "failed" || status === "denied"
        ? [{ assignmentId, status }]
        : []
    );
    return {
      resultReview: await runResultReview(
        {
          handoff,
          planId: assignmentPlanResult.plan.id,
          sharePaths,
          executionStatuses,
          workItemResults,
          finalResult,
        },
        settings?.agent
      ),
    };
  };
}
