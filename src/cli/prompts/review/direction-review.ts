import { createInterface } from "node:readline/promises";
import {
  directionActionSchema,
  type DirectionReview,
  type DirectionConfirmationRequest,
} from "@/application/governance/index.js";
import {
  confirmHumanAction,
  sanitizeTerminalText,
} from "@/infrastructure/terminal/index.js";

export async function collectDirectionReviewAction(review: DirectionReview) {
  const reader = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const proposal = review.executionDelegationProposal;
    const presentation = sanitizeTerminalText(
      JSON.stringify(
        {
          direction: review.proposal,
          executionDelegation: proposal,
        },
        null,
        2
      )
    );
    const choice = (
      await reader.question(
        `${presentation}\nApprove joint delegation / Reject / Revise / Cancel [approve/reject/revise/cancel]: `
      )
    )
      .trim()
      .toLowerCase();
    const binding = { reviewId: review.id, binding: review.binding };
    let action: unknown;
    if (choice === "reject") action = { ...binding, action: "reject" };
    if (choice === "revise") {
      const feedback = await reader.question("Revision feedback: ");
      action = { ...binding, action: "request-revision", feedback };
    }
    if (choice === "approve" && proposal) {
      const {
        durationMs,
        synthesisDigest: _synthesisDigest,
        rationale: _rationale,
        sources: _sources,
        ...bounds
      } = proposal;
      action = {
        ...binding,
        action: "approve",
        executionDelegation: {
          ...bounds,
          expiresAt: new Date(Date.now() + durationMs).toISOString(),
        },
      };
    }
    const parsed = directionActionSchema.safeParse(action);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  } finally {
    reader.close();
  }
}

export function confirmDirectionAtTerminal(
  request: DirectionConfirmationRequest
) {
  return confirmHumanAction(
    request.binding,
    JSON.stringify(
      { direction: request.review.proposal, action: request.action },
      null,
      2
    )
  );
}
