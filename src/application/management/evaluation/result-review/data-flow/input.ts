import { z } from "zod";
import {
  approvedDecisionSchema,
  executionDelegationSchema,
} from "@/application/governance/index.js";
import { repositorySnapshotSchema } from "@/contracts/repository/snapshot.js";
import { isInspectablePath } from "@/services/repository-inspection/index.js";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().min(1);
const integrationStatus = z.enum(["read-integrated", "write-integrated"]);
const workItemReference = z.object({
  workItemId: id,
  status: integrationStatus,
  digest,
});
const integratedResult = {
  planId: digest,
  snapshot: repositorySnapshotSchema,
  workItemResults: z.array(workItemReference).min(1),
};

// Project only the parts the review can corroborate; persisted Work Item
// sources and execution records are recovered separately through Governance.
const finalReviewSource = z.discriminatedUnion("status", [
  z.object({
    planId: digest,
    status: z.enum(["pending", "failed"]),
  }),
  z.object({ ...integratedResult, status: z.literal("read-integrated") }),
  z.object({
    ...integratedResult,
    status: z.literal("write-integrated"),
    artifacts: z.object({
      directory: id,
      patchDigest: digest,
      resultDigest: digest,
    }),
    changedPaths: z.array(id).min(1),
  }),
]);

export const reviewSharePathsSchema = z
  .array(z.string().min(1).max(1024).refine(isInspectablePath))
  .max(128);

export const resultReviewInputSchema = z.strictObject({
  handoff: z.object({
    decision: approvedDecisionSchema,
    executionDelegation: executionDelegationSchema,
  }),
  planId: digest,
  sharePaths: reviewSharePathsSchema.optional(),
  executionStatuses: z
    .array(
      z.object({
        assignmentId: id,
        status: z.enum(["failed", "denied", "pending"]),
      })
    )
    .optional(),
  workItemResults: z
    .array(
      z.object({
        planId: digest,
        workItemId: id,
        status: z.enum([
          "read-integrated",
          "write-integrated",
          "pending",
          "failed",
        ]),
      })
    )
    .optional(),
  finalResult: finalReviewSource.optional(),
});

export type ResultReviewInput = z.infer<typeof resultReviewInputSchema>;
