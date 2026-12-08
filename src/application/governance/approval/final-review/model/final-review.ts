import { z } from "zod";
import { governanceDigest } from "@/services/governance-records/index.js";
import { humanConfirmationEvidenceSchema } from "../../shared/confirmation.js";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const choice = z.enum(["accept", "reject", "defer"]);

export const finalReviewActionSchema = z.strictObject({
  reviewId: digest,
  binding: digest,
  action: choice,
});
export type FinalReviewAction = z.infer<typeof finalReviewActionSchema>;

const subject = z.strictObject({
  planId: digest,
  decisionId: z.string().min(1),
  delegationId: z.string().min(1),
  reportDigest: digest,
  finalResultDigest: digest.optional(),
});
export const finalReviewSchema = subject.extend({
  id: digest,
  binding: digest,
  resolution: z
    .strictObject({
      status: z.enum(["accepted", "rejected", "deferred"]),
      confirmation: humanConfirmationEvidenceSchema,
      confirmationBinding: digest,
      resolvedAt: z.iso.datetime(),
    })
    .optional(),
});

export type FinalReview = z.infer<typeof finalReviewSchema>;
export type FinalAcceptanceRecord = FinalReview & {
  resolution: NonNullable<FinalReview["resolution"]> & { status: "accepted" };
};

export function finalReviewBinding(value: z.infer<typeof subject>) {
  return governanceDigest({ purpose: "final-review", ...value });
}

export function finalActionBinding(action: FinalReviewAction) {
  return governanceDigest({ purpose: "final-review-confirmation", ...action });
}
