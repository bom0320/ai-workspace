import { interrupt } from "@langchain/langgraph";
import { finalReviewActionSchema } from "@/application/governance/index.js";
import type {
  PhaseBNodeInput,
  PhaseBNodeOutput,
} from "../../../../data-flow.js";

export function humanFinalReview(
  state: PhaseBNodeInput<"human-final-review">
): PhaseBNodeOutput<"human-final-review"> {
  if (!state.finalReview) return {};
  const action = finalReviewActionSchema.safeParse(
    interrupt({
      kind: "final-review",
      ...state.finalReview,
    })
  );
  const { review } = state.finalReview;
  if (
    !action.success ||
    action.data.reviewId !== review.id ||
    action.data.binding !== review.binding
  )
    return {
      finalReviewResult: {
        status: "denied",
        reason: "Invalid Final Review action or binding.",
      },
    };
  return { finalReviewAction: action.data };
}
