import { z } from "zod";
import {
  ceoEvaluationInputSchema,
  ceoEvaluationSchema,
} from "@/application/management/evaluation/ceo-evaluation/index.js";

export const executiveReportInputSchema = ceoEvaluationInputSchema.extend({
  ceoEvaluation: ceoEvaluationSchema,
});
export type ExecutiveReportInput = z.infer<typeof executiveReportInputSchema>;
