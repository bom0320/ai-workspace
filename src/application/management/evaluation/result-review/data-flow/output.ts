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

export const resultReviewObservationSchema = z.strictObject({
  origin: z.enum(["ledger", "workflow"]),
  status: text,
  level: z.literal("final").optional(),
  workItemId: text.optional(),
  assignmentId: text.optional(),
  failure: text.optional(),
  reason: text.optional(),
  sourceId: text.optional(),
  discrepancies: z.array(text).optional(),
  missingWorkItemIds: z.array(text).optional(),
  conflict: z
    .object({
      source: z.object({
        workItemId: text,
        assignmentId: text.optional(),
        digest,
      }),
      paths: z.array(text),
      earlierChanges: z.array(
        z.object({
          path: text,
          sources: z.array(
            z.object({
              workItemId: text,
              assignmentId: text.optional(),
              digest,
            })
          ),
        })
      ),
    })
    .optional(),
});

export const resultReviewSchema = resultReviewAssessmentSchema.extend({
  planId: digest.optional(),
  inputDigest: digest.optional(),
  shareScopeDigest: digest.optional(),
  failure: z
    .enum([
      "invalid-input",
      "source",
      "artifact",
      "insufficient-evidence",
      "sharing-authority",
      "context-limit",
      "agent",
      "timeout",
      "malformed-json",
      "invalid-schema",
      "invalid-reference",
      "inconsistent-assessment",
    ])
    .optional(),
  observations: z.array(resultReviewObservationSchema).optional(),
  sources: z.array(
    z.strictObject({
      id: text,
      kind: z.enum([
        "execution",
        "governance",
        "analysis",
        "task-contract",
        "change",
        "integration",
      ]),
      level: z.literal("final").optional(),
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
