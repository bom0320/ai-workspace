import { z } from "zod";
import { sourceReferenceSchema } from "@/contracts/management/source-reference.js";
import { scopedExecutionBoundsSchema } from "../../../policy/repository/execution/repository-execution-policy.js";
import { executionReviewShareScopesSchema } from "./execution-delegation.js";

export const executionDelegationDraftSchema =
  scopedExecutionBoundsSchema.extend({
    shareScopes: executionReviewShareScopesSchema,
    durationMs: z.number().int().positive(),
    rationale: z.string().trim().min(1),
    sources: z.array(sourceReferenceSchema).min(1),
  });

export const executionDelegationProposalSchema =
  executionDelegationDraftSchema.extend({
    policyVersion: z.number().int().positive(),
    synthesisDigest: z.string().regex(/^[a-f0-9]{64}$/),
  });

export type ExecutionDelegationProposal = z.infer<
  typeof executionDelegationProposalSchema
>;
