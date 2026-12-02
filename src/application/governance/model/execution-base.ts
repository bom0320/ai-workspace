import { z } from "zod";

export const executionBaseSchema = z.strictObject({
  commitSha: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  sources: z
    .array(
      z.strictObject({
        invocationId: z.string().min(1),
        resultDigest: z.string().regex(/^[a-f0-9]{64}$/),
      })
    )
    .min(1),
});

export type ExecutionBase = z.infer<typeof executionBaseSchema>;
