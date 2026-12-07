import { staffingAssignmentConstraintsSchema } from "@/application/management/allocation/analysis-assignment/index.js";
import {
  assessmentInputSchema,
  assessmentLimitsSchema,
} from "../../data-flow/assessment/input.js";
import { z } from "zod";
import { assessmentResultSchema } from "../../data-flow/assessment/output.js";

export const assessmentAgentInputSchema = assessmentInputSchema.extend({
  limits: assessmentLimitsSchema,
  delegatedRefinement: staffingAssignmentConstraintsSchema.optional(),
  refinementFeedback: z.string().optional(),
  previousRefinement: assessmentResultSchema.optional(),
});
export type AssessmentAgentInput = z.infer<typeof assessmentAgentInputSchema>;
export type AssessmentAgent = (input: AssessmentAgentInput) => Promise<unknown>;
