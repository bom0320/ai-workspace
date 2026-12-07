import {
  runCeoEvaluation,
  type CeoEvaluationAgent,
} from "@/application/management/evaluation/ceo-evaluation/index.js";
import type { PhaseBNodeInput, PhaseBNodeOutput } from "../../../data-flow.js";

export function createRunCeoEvaluationNode(
  options?: true | { agent?: CeoEvaluationAgent },
  sharePaths?: readonly string[]
) {
  const paths = sharePaths?.slice();
  const agent = options === true ? undefined : options?.agent;
  return async ({
    handoff,
    assignmentPlanResult,
    resultReview,
  }: PhaseBNodeInput<"run-ceo-evaluation">): Promise<
    PhaseBNodeOutput<"run-ceo-evaluation">
  > => {
    if (
      !options ||
      assignmentPlanResult?.status !== "prepared" ||
      !resultReview
    )
      return {};
    return {
      ceoEvaluation: await runCeoEvaluation(
        {
          handoff,
          planId: assignmentPlanResult.plan.id,
          resultReview,
          sharePaths: paths,
        },
        agent
      ),
    };
  };
}
