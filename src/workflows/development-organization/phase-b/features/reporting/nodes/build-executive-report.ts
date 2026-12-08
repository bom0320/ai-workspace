import { buildExecutiveReport } from "@/application/management/reporting/executive-report/index.js";
import type { PhaseBNodeInput, PhaseBNodeOutput } from "../../../data-flow.js";

export function createBuildExecutiveReportNode(
  sharePaths?: readonly string[],
  finalReview = false
) {
  const paths = sharePaths?.slice();
  return ({
    handoff,
    assignmentPlanResult,
    resultReview,
    ceoEvaluation,
  }: PhaseBNodeInput<"build-executive-report">): PhaseBNodeOutput<"build-executive-report"> => {
    if (
      assignmentPlanResult?.status !== "prepared" ||
      !resultReview ||
      !ceoEvaluation
    )
      return {};
    const input = {
      handoff,
      planId: assignmentPlanResult.plan.id,
      resultReview,
      sharePaths: paths,
    };
    const executiveReport = buildExecutiveReport({ ...input, ceoEvaluation });
    return {
      executiveReport,
      ...(finalReview &&
        executiveReport.status === "reported" && {
          finalReviewInput: { ...input, report: executiveReport },
        }),
    };
  };
}
