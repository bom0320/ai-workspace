import { z } from "zod";

const text = z.string().trim().min(1).max(4000);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const resultReviewEvidenceReferenceSchema = z.strictObject({
  sourceId: text,
});
export const resultReviewAssessmentSchema = z.strictObject({
  status: z.enum(["satisfied", "unsatisfied", "undetermined"]),
  summary: text,
  findings: z
    .array(
      z.strictObject({
        requirementId: text,
        workItemId: text.optional(),
        assignmentId: text.optional(),
        status: z.enum(["satisfied", "unsatisfied", "undetermined"]),
        description: text,
        evidence: z.array(resultReviewEvidenceReferenceSchema).max(32),
      })
    )
    .max(512),
  uncertainties: z.array(text).max(128),
});

export const resultReviewSchema = resultReviewAssessmentSchema.extend({
  planId: digest.optional(),
  inputDigest: digest.optional(),
  failure: z
    .enum([
      "invalid-input",
      "source",
      "artifact",
      "insufficient-evidence",
      "context-limit",
      "agent",
      "timeout",
      "invalid-result",
    ])
    .optional(),
  sources: z.array(
    z.strictObject({
      id: text,
      kind: z.enum([
        "execution",
        "analysis",
        "task-contract",
        "change",
        "integration",
      ]),
      workItemId: text.optional(),
      assignmentId: text.optional(),
      invocationId: text.optional(),
      digest: digest.optional(),
    })
  ),
});
export type ResultReview = z.infer<typeof resultReviewSchema>;
export type ResultReviewEvidenceReference = z.infer<
  typeof resultReviewEvidenceReferenceSchema
>;
