import { z } from "zod";
import {
  executionAssignmentsSchema,
  type ExecutionAssignment,
} from "@/contracts/management/execution-assignment.js";
import type { getAssignmentPlanContext } from "@/application/governance/index.js";
import type { WorkItem } from "@/contracts/management/work-item.js";

export type AssignmentPlanningContext = ReturnType<
  typeof getAssignmentPlanContext
> & {
  workItems: WorkItem[];
  revision?: { previousProposal: ExecutionAssignment[]; reason: string };
  repositoryAccessGuidance: { read: string; write: string };
};

export type AssignmentPlanAgent = (
  context: AssignmentPlanningContext
) => Promise<unknown>;

export const ceoAssignmentDecisionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("propose"),
    assignments: executionAssignmentsSchema,
  }),
  z.strictObject({
    type: z.literal("blocked"),
    reason: z.string().trim().min(1).max(1000),
  }),
]);
