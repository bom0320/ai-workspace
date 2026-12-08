import { reportedExecutiveReportSchema } from "@/application/management/reporting/executive-report/index.js";
import {
  ceoEvaluationInputSchema,
  validateCeoEvaluation,
} from "@/application/management/evaluation/ceo-evaluation/index.js";
import type { HumanConfirmation } from "@/infrastructure/terminal/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import { z } from "zod";
import { prepareExecutiveReportContext } from "../../../records/ceo-evaluation/prepare-ceo-evaluation-context.js";
import { readFinalResultArtifact } from "../../../records/final-results/final-result-records.js";
import { withGovernanceLedger } from "../../../records/ledger/governance-transaction.js";
import type { GovernanceLedger } from "../../../records/ledger/ledger.js";
import { resolveRecordedAssignmentPlan } from "../../../records/assignment-plans/assignment-plan-records.js";
import { consumeCurrentHumanConfirmation } from "../../shared/approval-input.js";
import {
  finalActionBinding,
  finalReviewActionSchema,
  finalReviewBinding,
  type FinalAcceptanceRecord,
  type FinalReview,
} from "../model/final-review.js";

const inputSchema = z.lazy(() =>
  ceoEvaluationInputSchema.extend({ report: reportedExecutiveReportSchema })
);
export type FinalReviewInput = z.infer<typeof inputSchema>;
export type FinalReviewResult =
  | { status: "accepted"; record: FinalAcceptanceRecord }
  | { status: "rejected" | "deferred"; record: FinalReview }
  | { status: "confirmation-required" | "denied"; reason: string };

export function validateFinalReviewSubject(
  raw: unknown,
  ledger: GovernanceLedger
) {
  const { report, ...input } = inputSchema.parse(raw);
  const evaluation = report.evaluation;
  const { binding } = report;
  const reviewDigest = governanceDigest(input.resultReview);
  if (
    binding.planId !== input.planId ||
    binding.reviewDigest !== reviewDigest ||
    evaluation.planId !== input.planId ||
    evaluation.reviewDigest !== reviewDigest ||
    binding.evaluationDigest !== governanceDigest(evaluation)
  )
    throw new Error("Report binding differs.");

  const prepared = prepareExecutiveReportContext(
    input,
    evaluation.status === "blocked",
    ledger
  );
  const { resultReview, ...facts } = prepared.context;
  const expectedFacts = {
    ...facts,
    finalResult: prepared.finalSummary,
    finalArtifactIssue: false,
  };
  if (
    report.facts.finalArtifactIssue ||
    prepared.finalArtifactIssue ||
    prepared.finalSummary?.changedPathsWithheld ||
    binding.contextDigest !== governanceDigest(prepared.context) ||
    governanceDigest(report.facts) !== governanceDigest(expectedFacts) ||
    governanceDigest(report.review ?? null) !==
      governanceDigest(prepared.reviewIssue ? null : resultReview)
  )
    throw new Error("Report evidence differs or cannot be shared.");
  if (evaluation.status === "evaluated") {
    if (
      evaluation.contextDigest !== binding.contextDigest ||
      report.readiness !== evaluation.readiness
    )
      throw new Error("Evaluation binding differs.");
    validateCeoEvaluation(evaluation, prepared.context);
  } else if (report.readiness !== "undetermined")
    throw new Error("Evaluation is unavailable.");

  const limitations = [
    ...new Set([
      ...prepared.context.limitations,
      ...(evaluation.status === "evaluated" ? evaluation.limitations : []),
      ...(prepared.reviewIssue
        ? [`Result Review withheld: ${prepared.reviewIssue}.`]
        : []),
    ]),
  ];
  if (governanceDigest(limitations) !== governanceDigest(report.limitations))
    throw new Error("Report limitations differ.");

  const { entry, decision, delegation } = resolveRecordedAssignmentPlan(
    ledger,
    input.handoff,
    input.planId
  );
  const final = entry.finalResults?.find(
    ({ digest }) => digest === prepared.finalSummary?.recordDigest
  );
  const subject = {
    planId: input.planId,
    decisionId: decision.id,
    delegationId: delegation.id,
    reportDigest: governanceDigest(report),
    ...(final && { finalResultDigest: final.digest }),
  };
  return {
    entry,
    report,
    final,
    subject,
    binding: finalReviewBinding(subject),
  };
}

// Internal writer. Called only from Phase B immediately after verified reporting.
export function prepareFinalReview(raw: unknown) {
  return withGovernanceLedger((ledger, save) => {
    const verified = validateFinalReviewSubject(raw, ledger);
    const { entry, binding, subject, final, report } = verified;
    const patch =
      final?.result.status === "write-integrated"
        ? readFinalResultArtifact(final.result).patch.toString("utf8")
        : undefined;
    const existing = entry.finalReviews?.find(({ id }) => id === binding);
    if (existing?.resolution) throw new Error("Review already resolved.");
    const review = existing ?? { ...subject, id: binding, binding };
    if (!existing) {
      (entry.finalReviews ??= []).push(review);
      save();
    }
    return { review, report, patch };
  });
}

function requirePendingReview(
  raw: unknown,
  actionInput: unknown,
  ledger: GovernanceLedger
) {
  const action = finalReviewActionSchema.parse(actionInput);
  const verified = validateFinalReviewSubject(raw, ledger);
  const review = verified.entry.finalReviews?.find(
    ({ id }) => id === action.reviewId
  );
  if (
    !review ||
    review.resolution ||
    review.binding !== action.binding ||
    verified.binding !== action.binding
  )
    throw new Error("Review is unavailable or changed.");
  return { ...verified, review, action };
}

export function prepareFinalReviewConfirmation(
  raw: unknown,
  actionInput: unknown
) {
  return withGovernanceLedger((ledger) => {
    const { review, action, report, final } = requirePendingReview(
      raw,
      actionInput,
      ledger
    );
    const patch =
      final?.result.status === "write-integrated"
        ? readFinalResultArtifact(final.result).patch.toString("utf8")
        : undefined;
    return {
      review,
      action,
      binding: finalActionBinding(action),
      report,
      patch,
    };
  });
}

export type FinalReviewConfirmationRequest = ReturnType<
  typeof prepareFinalReviewConfirmation
>;

export function finalizeFinalReview(
  raw: unknown,
  actionInput: unknown,
  receipt?: HumanConfirmation
): FinalReviewResult {
  try {
    const action = finalReviewActionSchema.parse(actionInput);
    const confirmation = consumeCurrentHumanConfirmation(
      receipt,
      finalActionBinding(action)
    );
    const withoutReceipt = !receipt;
    return withGovernanceLedger((ledger, save) => {
      const { review } = requirePendingReview(raw, action, ledger);
      if (!confirmation)
        return withoutReceipt
          ? {
              status: "confirmation-required",
              reason: "Human Final Review requires a terminal confirmation.",
            }
          : {
              status: "denied",
              reason: "Human Final Review confirmation was invalid.",
            };
      const status = {
        accept: "accepted",
        reject: "rejected",
        defer: "deferred",
      }[action.action] as "accepted" | "rejected" | "deferred";
      const resolvedAt = new Date().toISOString();
      if (status === "accepted") {
        const resolution = {
          status,
          confirmation,
          resolvedAt,
          confirmationBinding: finalActionBinding(action),
        };
        review.resolution = resolution;
        save();
        return { status, record: { ...review, resolution } };
      }
      review.resolution = {
        status,
        confirmation,
        resolvedAt,
        confirmationBinding: finalActionBinding(action),
      };
      save();
      return { status, record: structuredClone(review) };
    });
  } catch {
    return {
      status: "denied",
      reason:
        "Final Review provenance, binding or artifact could not be verified.",
    };
  }
}
