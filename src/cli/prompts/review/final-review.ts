import { createHash } from "node:crypto";
import { governanceDigest } from "@/services/governance-records/index.js";
import {
  finalActionBinding,
  finalReviewActionSchema,
  type FinalReviewConfirmationRequest,
} from "@/application/governance/index.js";
import {
  chooseHumanAction,
  sanitizeTerminalText,
} from "@/infrastructure/terminal/index.js";
import { formatFinalReview } from "../../presenters/governance/final-review.js";

export function collectFinalReviewAction(
  presentation: Pick<
    FinalReviewConfirmationRequest,
    "report" | "review" | "patch"
  >
) {
  const { report, review, patch } = presentation;
  const expectedPatch = report.facts.finalResult?.artifact?.patchDigest;
  if (
    governanceDigest(report) !== review.reportDigest ||
    (patch === undefined) !== (expectedPatch === undefined) ||
    (patch !== undefined &&
      createHash("sha256").update(patch).digest("hex") !== expectedPatch)
  )
    throw new Error(
      "Final Review report or patch no longer matches the review binding."
    );
  for (;;) {
    let showDetails = false;
    const result = chooseHumanAction(formatFinalReview(presentation), [
      ...(["accept", "reject", "defer"] as const).map((choice) => ({
        label: {
          accept: "Accept result",
          reject: "Reject result",
          defer: "Defer decision",
        }[choice],
        resolve: () => {
          const action = finalReviewActionSchema.parse({
            reviewId: review.id,
            binding: review.binding,
            action: choice,
          });
          return { action, binding: finalActionBinding(action) };
        },
      })),
      {
        label: "View full report, evidence and changes",
        resolve: () => {
          console.log(sanitizeTerminalText(JSON.stringify(report, null, 2)));
          if (patch) console.log(sanitizeTerminalText(patch));
          showDetails = true;
          return null;
        },
      },
    ]);
    if (!showDetails) return result;
  }
}
