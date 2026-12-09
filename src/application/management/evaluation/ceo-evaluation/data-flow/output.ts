import { z } from "zod";

const text = z.string().trim().min(1).max(4000);
const digest = z.string().regex(/^[a-f0-9]{64}$/);

export const ceoFindingSourceCategories = {
  goalAlignment: ["goal", "approval", "decomposition", "review"],
  decisionQuality: ["analysis", "comparison", "synthesis"],
  organizationalEffectiveness: [
    "staffing",
    "decomposition",
    "plan",
    "integration",
  ],
  executionEfficiency: ["metrics"],
  governanceAndRisk: ["approval", "governance", "execution", "review"],
  outcomeReadiness: ["execution", "integration", "review"],
};

export const ceoLifecycleAssessmentSchema = z.strictObject({
  summary: text,
  findings: z
    .array(
      z.strictObject({
        area: z.enum(
          Object.keys(
            ceoFindingSourceCategories
          ) as (keyof typeof ceoFindingSourceCategories)[]
        ),
        kind: z.enum(["achievement", "issue", "risk", "improvement"]),
        description: text,
        sourceIds: z.array(text).min(1).max(32),
      })
    )
    .max(32),
  limitations: z.array(text).max(64),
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
      "malformed-json",
      "invalid-schema",
      "invalid-reference",
      "insufficient-evidence",
    ]),
    reason: text,
    referenceIssue: z
      .strictObject({
        code: z.enum(["unknown-source", "duplicate-source"]),
        findingIndex: z.number().int().min(0).max(31),
        sourceIndex: z.number().int().min(0).max(31),
      })
      .optional(),
    planId: digest.optional(),
    reviewDigest: digest.optional(),
  }),
]);
export type CeoLifecycleAssessment = z.infer<
  typeof ceoLifecycleAssessmentSchema
>;
export type CeoEvaluation = z.infer<typeof ceoEvaluationSchema>;
