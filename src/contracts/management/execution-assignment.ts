import { z } from "zod";
import { sourceReferenceSchema } from "./source-reference.js";

import { pathScopeSchema } from "../repository/context-access-policy.js";

const text = z.string().trim().min(1);

export const executionAssignmentSchema = z
  .object({
    id: text,
    workItemId: text,
    specialistId: text,
    repositoryAccessCeiling: z.enum(["read", "write"]),
    contextRequest: z
      .strictObject({
        readScopes: z.array(pathScopeSchema).min(1).max(32),
        initialReadPaths: z.array(text).min(1).max(32),
      })
      .optional(),
    objective: text,
    deliverable: text,
    rationale: z
      .strictObject({
        specialist: text,
        access: text,
        dependencies: z.array(
          z.strictObject({
            assignmentId: text,
            reason: text,
            requiredDeliverable: text,
          })
        ),
        sources: z.array(sourceReferenceSchema).optional(),
      })
      .optional(),
    dependsOn: z.array(text).refine((ids) => new Set(ids).size === ids.length),
  })
  .strict();

export const executionAssignmentsSchema = z
  .array(executionAssignmentSchema)
  .min(1);
export type ExecutionAssignment = z.infer<typeof executionAssignmentSchema>;
