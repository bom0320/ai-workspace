import { prepareFinalReview } from "@/application/governance/approval/final-review/flow/final-review.js";
import type {
  PhaseBNodeInput,
  PhaseBNodeOutput,
} from "../../../../data-flow.js";

export function prepareFinalReviewNode(
  state: PhaseBNodeInput<"prepare-final-review">
): PhaseBNodeOutput<"prepare-final-review"> {
  try {
    return { finalReview: prepareFinalReview(state.finalReviewInput) };
  } catch {
    return {
      finalReviewResult: {
        status: "denied",
        reason:
          "Executive Report or final artifact is unavailable for Human review.",
      },
    };
  }
}
