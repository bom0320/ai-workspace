import { z } from "zod";

import type { StaffingContext } from "./context.js";

import { analysisAssignmentSchema } from "@/contracts/management/analysis-assignment.js";
import { staffingProposalSchema } from "../model/staffing.js";

// CEO messages share the proposal fields but cannot supply Harness-owned data.
export const staffingAssignmentDraftSchema = analysisAssignmentSchema.omit({
  assignmentId: true,
});

export const staffingDraftSchema = staffingProposalSchema
  .omit({
    id: true,
    goal: true,
    snapshot: true,
  })
  .extend({
    assignments: z.array(staffingAssignmentDraftSchema).min(1),
  })
  .strict();

// Inspection is a request, not permission to access Repository files.
export const ceoStaffingDecisionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("propose"), draft: staffingDraftSchema }).strict(),
  z.strictObject({
    type: z.literal("discover"),
    directory: z.string().min(1).optional(),
    query: z.string().trim().min(1).optional(),
    offset: z.number().int().nonnegative().optional(),
    reason: z.string().min(1),
  }),
  z
    .object({
      type: z.literal("inspect"),
      paths: z.array(z.string().min(1)).min(1),
      reason: z.string().min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("escalate"),
      reason: z.string().min(1),
      questions: z.array(z.string().min(1)).min(1),
    })
    .strict(),
]);

export type StaffingAssignmentDraft = z.infer<
  typeof staffingAssignmentDraftSchema
>;
export type StaffingDraft = z.infer<typeof staffingDraftSchema>;
export type CEOStaffingDecision = z.infer<typeof ceoStaffingDecisionSchema>;

// The CEO receives only a projected Context, never Harness-owned discovery state.
export type CEOStaffingAgent = (
  context: StaffingContext
) => Promise<CEOStaffingDecision>;
