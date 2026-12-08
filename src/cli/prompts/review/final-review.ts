import { createInterface } from "node:readline/promises";
import {
  finalReviewActionSchema,
  type FinalReview,
  type FinalReviewConfirmationRequest,
} from "@/application/governance/index.js";
import { confirmHumanAction } from "@/infrastructure/terminal/index.js";
import { formatFinalReview } from "../../presenters/governance/final-review.js";

export async function collectFinalReviewAction(
  presentation: Pick<
    FinalReviewConfirmationRequest,
    "report" | "review" | "patch"
  >
) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return null;
  const reader = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const reviewText = formatFinalReview(presentation).replace(
      /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`
    );
    const response = await reader.question(
      `${reviewText}\nAccept / Reject / Defer: `
    );
    const { id: reviewId, binding }: FinalReview = presentation.review;
    const parsed = finalReviewActionSchema.safeParse({
      reviewId,
      binding,
      action: response.trim().toLowerCase(),
    });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  } finally {
    reader.close();
  }
}

export function confirmFinalReviewAtTerminal(
  request: FinalReviewConfirmationRequest
) {
  return confirmHumanAction(
    request.binding,
    `Selected final decision: ${request.action.action}\n${formatFinalReview(request)}`
  );
}
