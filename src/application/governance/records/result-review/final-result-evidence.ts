import {
  assertRepositoryMatchesSnapshot,
  RepositorySnapshotMismatchError,
} from "@/services/repository-snapshot/index.js";
import type {
  ResultReviewContext,
  ResultReviewInput,
} from "@/application/management/evaluation/result-review/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import {
  readFinalResultArtifact,
  resolveRecordedFinalResult,
} from "../final-results/final-result-records.js";
import type { GovernanceLedger } from "../ledger/ledger.js";

export class ResultReviewArtifactError extends Error {}

export function finalResultEvidence(
  ledger: GovernanceLedger,
  input: ResultReviewInput,
  canShare: (paths: readonly string[]) => boolean,
  maxPatchBytes: number
): {
  evidence: Omit<ResultReviewContext["evidence"][number], "id">[];
  limitation?: string;
} {
  const { handoff, planId, finalResult } = input;
  if (finalResult && finalResult.planId !== planId)
    throw new Error("Final Result Plan differs.");
  const recorded = resolveRecordedFinalResult(ledger, handoff, planId);
  if (!recorded) {
    const reported = finalResult?.status;
    return {
      evidence: [
        { kind: "integration", level: "final", content: { reported } },
      ],
      limitation: "A recorded Final Result is unavailable for review.",
    };
  }
  const { result } = recorded;
  if (
    finalResult &&
    (finalResult.status === "read-integrated" ||
      finalResult.status === "write-integrated") &&
    governanceDigest(finalResult) !== governanceDigest(result)
  )
    throw new Error("Reported Final Result differs from the recorded result.");
  let repositoryAtReview:
    "matches-approved-snapshot" | "differs" | "unavailable" | undefined;
  if (result.status === "read-integrated") {
    try {
      assertRepositoryMatchesSnapshot(result.snapshot);
      repositoryAtReview = "matches-approved-snapshot";
    } catch (error) {
      repositoryAtReview =
        error instanceof RepositorySnapshotMismatchError
          ? "differs"
          : "unavailable";
    }
  }
  const evidence: Omit<ResultReviewContext["evidence"][number], "id">[] = [
    {
      kind: "integration",
      level: "final",
      digest: recorded.digest,
      content: {
        status: result.status,
        workItemResults: result.workItemResults,
        ...(repositoryAtReview && { repositoryAtReview }),
      },
    },
  ];
  if (result.status === "read-integrated") return { evidence };
  try {
    const { patch, paths, verification } = readFinalResultArtifact(result);
    if (!canShare(paths) || patch.length > maxPatchBytes)
      return {
        evidence,
        limitation:
          "Final patch is outside the review sharing scope or patch limit.",
      };
    evidence.push({
      kind: "change",
      level: "final",
      digest: result.artifacts.patchDigest,
      content: { patch: patch.toString("utf8"), verification },
    });
    return { evidence };
  } catch (cause) {
    throw new ResultReviewArtifactError("Final artifact verification failed.", {
      cause,
    });
  }
}
