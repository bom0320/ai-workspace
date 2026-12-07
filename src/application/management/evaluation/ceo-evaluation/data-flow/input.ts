import { z } from "zod";
import {
  approvedDecisionSchema,
  executionDelegationSchema,
} from "@/application/governance/index.js";
import {
  resultReviewSchema,
  reviewSharePathsSchema,
} from "@/application/management/evaluation/result-review/index.js";

export const ceoEvaluationInputSchema = z.strictObject({
  handoff: z.object({
    decision: approvedDecisionSchema,
    executionDelegation: executionDelegationSchema,
  }),
  planId: z.string().regex(/^[a-f0-9]{64}$/),
  resultReview: resultReviewSchema,
  sharePaths: reviewSharePathsSchema.optional(),
});
export type CeoEvaluationInput = z.infer<typeof ceoEvaluationInputSchema>;
