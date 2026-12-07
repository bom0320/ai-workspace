import { z } from "zod";

const text = z.string().trim().min(1).max(4000);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const reference = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("finding"), requirementId: text }),
  z.strictObject({
    kind: z.literal("observation"),
    index: z.number().int().nonnegative(),
  }),
  z.strictObject({ kind: z.literal("evidence"), sourceId: text }),
]);
const target = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("work"),
    workItemId: text,
    assignmentId: text.optional(),
    reason: text,
  }),
  z.strictObject({
    kind: z.enum(["integration", "result-review"]),
    reason: text,
  }),
]);

export const ceoJudgmentSchema = z.strictObject({
  action: z.enum(["continue", "rework", "reassign", "escalate", "complete"]),
  rationale: text,
  targets: z.array(target).max(64),
  references: z.array(reference).min(1).max(128),
  uncertainties: z.array(text).max(64),
});
export const ceoEvaluationSchema = z.discriminatedUnion("status", [
  ceoJudgmentSchema.extend({
    status: z.literal("evaluated"),
    planId: digest,
    reviewDigest: digest,
  }),
  z.strictObject({
    status: z.literal("blocked"),
    failure: z.enum([
      "invalid-input",
      "source",
      "artifact",
      "sharing-authority",
      "insufficient-review",
      "context-limit",
      "timeout",
      "agent",
      "invalid-evaluation",
    ]),
    reason: text,
    planId: digest.optional(),
    reviewDigest: digest.optional(),
  }),
]);
export type CeoEvaluation = z.infer<typeof ceoEvaluationSchema>;
export type CeoEvaluationTarget = z.infer<typeof target>;
export type CeoEvaluationReference = z.infer<typeof reference>;
