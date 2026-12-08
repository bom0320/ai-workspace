import type { FinalReviewConfirmationRequest } from "@/application/governance/index.js";

export function formatFinalReview({
  report,
  review,
  patch,
}: Pick<
  FinalReviewConfirmationRequest,
  "report" | "review" | "patch"
>): string {
  return [
    `Human Final Review ${review.id}`,
    "This decision records acceptance, rejection or deferral.",
    JSON.stringify(report, null, 2),
    ...(patch === undefined ? [] : ["Verified patch", patch]),
  ].join("\n");
}
