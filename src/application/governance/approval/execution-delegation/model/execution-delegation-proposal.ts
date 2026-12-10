import { z } from "zod";
import { sourceReferenceSchema } from "@/contracts/management/source-reference.js";
import { scopedExecutionBoundsSchema } from "../../../policy/repository/execution/repository-execution-policy.js";

export const executionDelegationDraftSchema = scopedExecutionBoundsSchema
  .omit({ budget: true })
  .extend({
    rationale: z.string().trim().min(1),
    sources: z.array(sourceReferenceSchema).min(1),
  });

export const executionDelegationProposalSchema =
  executionDelegationDraftSchema.extend({
    budget: scopedExecutionBoundsSchema.shape.budget,
    durationMs: z.number().int().positive(),
    policyVersion: z.number().int().positive(),
    synthesisDigest: z.string().regex(/^[a-f0-9]{64}$/),
  });

export type ExecutionDelegationProposal = z.infer<
  typeof executionDelegationProposalSchema
>;
