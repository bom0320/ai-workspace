import { z } from "zod";
import {
  approvedDecisionSchema,
  executionDelegationSchema,
  finalResultSchema,
  assignmentExecutionFailureStageSchema,
} from "@/application/governance/index.js";
import { isInspectablePath } from "@/services/repository-inspection/index.js";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().min(1);
const pendingReason = z.enum([
  "context-required",
  "execution-in-progress",
  "assignment-failed",
  "assignment-denied",
  "dependency-pending",
  "dependency-failed",
  "dependency-scope",
  "dependency-artifact",
  "dependency-authority",
]);
const conflictSource = z.object({
  workItemId: id,
  assignmentId: id.optional(),
  digest,
});
const reportedConflict = z.object({
  source: conflictSource,
  expectedPaths: z.array(id),
  earlierChanges: z.array(
    z.object({ path: id, sources: z.array(conflictSource) })
  ),
});
const integrationFailure = z.enum([
  "source",
  "artifact",
  "workspace",
  "patch",
  "scope",
  "verification",
  "preservation",
  "cleanup",
]);
const finalReviewSource = z.union([
  finalResultSchema,
  z.object({
    planId: digest,
    status: z.literal("pending"),
    missingWorkItemIds: z.array(id),
  }),
  z.object({
    planId: digest,
    status: z.literal("failed"),
    failure: integrationFailure,
    conflict: reportedConflict.optional(),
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
        failure: z
          .union([assignmentExecutionFailureStageSchema, z.literal("runtime")])
          .optional(),
        reason: z.string().optional(),
      })
    )
    .optional(),
  pendingAssignments: z
    .array(
      z.object({ assignmentId: id, workItemId: id, reason: pendingReason })
    )
    .optional(),
  pendingWorkItems: z
    .array(z.object({ workItemId: id, reason: pendingReason }))
    .optional(),
  workItemResults: z
    .array(
      z.object({
        planId: digest,
        workItemId: id,
        failure: integrationFailure.optional(),
        conflict: reportedConflict.optional(),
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
