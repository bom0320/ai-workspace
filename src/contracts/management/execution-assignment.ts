import { z } from "zod";
import { sourceReferenceSchema } from "./source-reference.js";

const text = z.string().trim().min(1);

export const executionAssignmentSchema = z
  .object({
    id: text,
    workItemId: text,
    specialistId: text,
    repositoryAccessCeiling: z.enum(["read", "write"]),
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
