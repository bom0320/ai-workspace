import { z } from "zod";
import { ceoEvaluationSchema } from "@/application/management/evaluation/ceo-evaluation/index.js";
import { resultReviewSchema } from "@/application/management/evaluation/result-review/index.js";

const text = z.string().min(1);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const integrationStatus = z.enum(["read-integrated", "write-integrated"]);
const readiness = z.enum(["ready-for-review", "not-ready", "undetermined"]);
const work = {
  id: text,
  objective: text,
  deliverable: text,
  dependsOn: z.array(text),
};
const artifact = z.strictObject({
  resultDigest: digest,
  patchDigest: digest.optional(),
});

export const reportedExecutiveReportSchema = z.strictObject({
  status: z.literal("reported"),
  binding: z.strictObject({
    planId: digest,
    reviewDigest: digest,
    evaluationDigest: digest,
    contextDigest: digest,
  }),
  facts: z.strictObject({
    goal: z.strictObject({
      objective: text,
      constraints: z.array(z.string()).optional(),
    }),
    approvedDirection: text,
    workItems: z.array(z.strictObject(work)),
    assignments: z.array(
      z.strictObject({
        ...work,
        workItemId: text,
        specialistId: text,
        status: z.enum([
          "pending",
          "prepared",
          "in-progress",
          "completed",
          "failed",
        ]),
      })
    ),
    sources: z.array(
      z.strictObject({
        id: text,
        category: z.enum([
          "goal",
          "staffing",
          "analysis",
          "comparison",
          "synthesis",
          "approval",
          "decomposition",
          "plan",
          "execution",
          "integration",
          "review",
          "metrics",
          "governance",
        ]),
        availability: z.enum(["available", "limited", "unavailable"]),
        data: z.record(z.string(), z.unknown()),
      })
    ),
    limitations: z.array(text),
    finalStatus: integrationStatus.optional(),
    canComplete: z.boolean(),
    delegation: z.strictObject({
      expiresAt: z.iso.datetime(),
      remainingExecutions: z.number(),
      maxTimeoutMs: z.number(),
      readScopeCount: z.number(),
      writeScopeCount: z.number(),
    }),
    finalResult: z
      .strictObject({
        status: integrationStatus,
        recordDigest: digest,
        snapshotCommitSha: text,
        workItemResults: z.array(
          z.strictObject({
            workItemId: text,
            status: integrationStatus,
            digest,
          })
        ),
        changedPaths: z.array(text).optional(),
        changedPathsWithheld: z.boolean().optional(),
        artifact: artifact.optional(),
        verification: z
          .strictObject({ passed: z.literal(true), commands: z.array(text) })
          .optional(),
      })
      .optional(),
    finalArtifactIssue: z.boolean(),
  }),
  review: z.lazy(() => resultReviewSchema).optional(),
  evaluation: z.lazy(() => ceoEvaluationSchema),
  readiness,
  limitations: z.array(text),
});
