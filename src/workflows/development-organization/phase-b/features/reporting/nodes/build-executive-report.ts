import { buildExecutiveReport } from "@/application/management/reporting/executive-report/index.js";
import type { PhaseBNodeInput, PhaseBNodeOutput } from "../../../data-flow.js";

export function createBuildExecutiveReportNode(sharePaths?: readonly string[]) {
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
    return {
      executiveReport: buildExecutiveReport({
        handoff,
        planId: assignmentPlanResult.plan.id,
        resultReview,
        ceoEvaluation,
        sharePaths: paths,
      }),
    };
  };
}
