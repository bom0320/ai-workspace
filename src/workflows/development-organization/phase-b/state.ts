import type { PhaseBOutcome } from "./outcome.js";
import type {
  FinalReviewInput,
  FinalReviewResult,
  FinalReviewConfirmationRequest,
} from "@/application/governance/index.js";
import { finalReviewActionSchema } from "@/application/governance/index.js";
import type { ExecutiveReport } from "@/application/management/reporting/executive-report/index.js";
import { ceoEvaluationSchema } from "@/application/management/evaluation/ceo-evaluation/index.js";
import { resultReviewSchema } from "@/application/management/evaluation/result-review/index.js";
import type { WorkItemIntegrationOutput } from "@/application/integration/work-item/index.js";
import type { AssignmentIntegrationOutput } from "@/application/integration/assignment/index.js";
import type { VerifiedPhaseBContext } from "@/application/governance/index.js";
import type { AssignmentPlanningOutput } from "@/application/management/allocation/execution-assignment/index.js";
import type { AssignmentExecutionOutput } from "./features/execution/coordination/work-item/coordinate-work-item-executions.js";
import { StateSchema } from "@langchain/langgraph";
import { z } from "zod";
import { workDecompositionResultSchema } from "@/application/management/work-decomposition/index.js";
import { phaseBHandoffSchema } from "../contracts/phase-handoff.js";

export const phaseBInput = new StateSchema({ handoff: phaseBHandoffSchema });

export const phaseBState = new StateSchema({
  phaseOutcome: z.custom<PhaseBOutcome>().optional(),
  ...phaseBInput.fields,
  handoffResult: z
    .discriminatedUnion("status", [
      z
        .object({
          status: z.literal("accepted"),
          approved: z.custom<VerifiedPhaseBContext>(),
        })
        .strict(),
      z.object({ status: z.literal("denied"), reason: z.string() }).strict(),
    ])
    .optional(),
  assignmentExecutionResult: z.custom<AssignmentExecutionOutput>().optional(),
  assignmentPlanResult: z.custom<AssignmentPlanningOutput>().optional(),
  workDecompositionResult: workDecompositionResultSchema.optional(),
  workItemResults: z.array(z.custom<AssignmentIntegrationOutput>()).optional(),
  finalReviewInput: z.custom<FinalReviewInput>().optional(),
  finalReview: z
    .custom<Omit<FinalReviewConfirmationRequest, "action" | "binding">>()
    .optional(),
  finalReviewAction: finalReviewActionSchema.optional(),
  finalReviewResult: z.custom<FinalReviewResult>().optional(),
  executiveReport: z.custom<ExecutiveReport>().optional(),
  ceoEvaluation: ceoEvaluationSchema.optional(),
  resultReview: resultReviewSchema.optional(),
  finalResult: z.custom<WorkItemIntegrationOutput>().optional(),
});

export type PhaseBState = typeof phaseBState.State;
