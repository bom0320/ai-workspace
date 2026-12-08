import { governanceDigest } from "@/services/governance-records/index.js";
import { readFinalResultArtifact } from "../../../records/final-results/final-result-records.js";
import { withGovernanceLedger } from "../../../records/ledger/governance-transaction.js";
import { finalReviewSchema } from "../model/final-review.js";
import {
  validateFinalReviewSubject,
  type FinalReviewInput,
  type FinalReviewResult,
} from "./final-review.js";

export type AcceptedDeliveryInput = {
  finalReviewInput?: FinalReviewInput;
  finalReviewResult?: FinalReviewResult;
};

export function resolveAcceptedDeliveryTarget({
  finalReviewInput,
  finalReviewResult,
}: AcceptedDeliveryInput) {
  if (
    finalReviewResult?.status === "rejected" ||
    finalReviewResult?.status === "deferred"
  )
    return { status: "not-requested" } as const;

  if (finalReviewResult?.status !== "accepted")
    throw new Error("Final Acceptance is required for delivery.");

  return withGovernanceLedger((ledger) => {
    const claimed = finalReviewSchema.parse(finalReviewResult.record);
    const { entry, report, binding, final } = validateFinalReviewSubject(
      finalReviewInput,
      ledger
    );
    const record = entry.finalReviews?.find(({ id }) => id === binding);
    if (
      record?.resolution?.status !== "accepted" ||
      governanceDigest(record) !== governanceDigest(claimed)
    )
      throw new Error("Final Acceptance does not match the Governance record.");
    if (final?.result.status === "read-integrated")
      return { status: "not-needed" } as const;
    if (
      !final ||
      final.result.status !== "write-integrated" ||
      !record.finalResultDigest ||
      record.finalResultDigest !== final.digest ||
      !report.facts.canComplete ||
      report.readiness !== "ready-for-review" ||
      report.evaluation.status !== "evaluated" ||
      report.evaluation.readiness !== "ready-for-review"
    )
      throw new Error("Accepted result is not ready for repository delivery.");

    const { patch, paths } = readFinalResultArtifact(final.result);
    return {
      status: "ready",
      target: {
        acceptanceId: record.id,
        finalResultDigest: final.digest,
        repositoryRoot: final.result.snapshot.repositoryRoot,
        baseCommit: final.result.snapshot.commitSha,
        paths,
        patch,
        artifacts: final.result.artifacts,
      },
    } as const;
  });
}
