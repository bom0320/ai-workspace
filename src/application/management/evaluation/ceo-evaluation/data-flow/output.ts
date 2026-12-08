import { z } from "zod";

const text = z.string().trim().min(1).max(4000);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const assessmentAreas = [
  "goalAlignment",
  "decisionQuality",
  "organizationalEffectiveness",
  "executionEfficiency",
  "governanceAndRisk",
  "outcomeReadiness",
] as const;
const area = z.enum(assessmentAreas);
const reference = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("lifecycle"), sourceId: text }),
  z.strictObject({ kind: z.literal("finding"), requirementId: text }),
  z.strictObject({
    kind: z.literal("observation"),
    index: z.number().int().nonnegative(),
  }),
  z.strictObject({ kind: z.literal("evidence"), sourceId: text }),
]);
const references = z.array(reference).max(32);
const assessment = z.strictObject({
  status: z.enum(["satisfactory", "concern", "undetermined"]),
  rationale: text,
  references,
});
const finding = z.strictObject({
  area,
  kind: z.enum(["achievement", "issue", "risk", "unresolved"]),
  description: text,
  references: references.min(1),
  blocksReadiness: z.literal(true).optional(),
});
export const ceoLifecycleAssessmentSchema = z.strictObject({
  summary: text,
  assessments: z.strictObject({
    goalAlignment: assessment,
    decisionQuality: assessment,
    organizationalEffectiveness: assessment,
    executionEfficiency: assessment,
    governanceAndRisk: assessment,
    outcomeReadiness: assessment,
  }),
  findings: z.array(finding).max(32),
  lessonsLearned: z
    .array(z.strictObject({ description: text, references: references.min(1) }))
    .max(32),
  limitations: z.array(text).max(64),
  readiness: z.enum(["ready-for-review", "not-ready", "undetermined"]),
});
export const ceoEvaluationSchema = z.discriminatedUnion("status", [
  ceoLifecycleAssessmentSchema.extend({
    status: z.literal("evaluated"),
    planId: digest,
    reviewDigest: digest,
    contextDigest: digest,
    limitations: z.array(text).max(128),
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
export type CeoLifecycleAssessment = z.infer<
  typeof ceoLifecycleAssessmentSchema
>;
export type CeoEvaluationAssessment = z.infer<typeof assessment>;
export type CeoEvaluation = z.infer<typeof ceoEvaluationSchema>;
export type CeoEvaluationReference = z.infer<typeof reference>;
