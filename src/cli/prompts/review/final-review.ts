import { createInterface } from "node:readline/promises";
import {
  finalReviewActionSchema,
  type FinalReview,
  type FinalReviewConfirmationRequest,
} from "@/application/governance/index.js";
import {
  confirmHumanAction,
  sanitizeTerminalText,
} from "@/infrastructure/terminal/index.js";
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
    const reviewText = sanitizeTerminalText(formatFinalReview(presentation));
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
