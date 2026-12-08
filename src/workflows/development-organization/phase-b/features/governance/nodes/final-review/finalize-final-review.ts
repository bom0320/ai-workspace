import {
  finalizeFinalReview,
  prepareFinalReviewConfirmation,
} from "@/application/governance/approval/final-review/flow/final-review.js";
import { type FinalReviewConfirmationRequest } from "@/application/governance/index.js";
import type { HumanConfirmation } from "@/infrastructure/terminal/index.js";
import type {
  PhaseBNodeInput,
  PhaseBNodeOutput,
} from "../../../../data-flow.js";

export type ConfirmFinalReview = (
  request: FinalReviewConfirmationRequest
) => HumanConfirmation | null | Promise<HumanConfirmation | null>;

export function createFinalizeFinalReviewNode(confirm?: ConfirmFinalReview) {
  return async (
    state: PhaseBNodeInput<"finalize-final-review">
  ): Promise<PhaseBNodeOutput<"finalize-final-review">> => {
    try {
      const request = prepareFinalReviewConfirmation(
        state.finalReviewInput,
        state.finalReviewAction
      );
      const receipt = await confirm?.(structuredClone(request));
      return {
        finalReviewResult: finalizeFinalReview(
          state.finalReviewInput,
          request.action,
          receipt ?? undefined
        ),
      };
    } catch {
      return {
        finalReviewResult: {
          status: "denied",
          reason: "Final Review validation or Human confirmation failed.",
        },
      };
    }
  };
}
