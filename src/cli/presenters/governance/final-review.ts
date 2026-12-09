import type { FinalReviewConfirmationRequest } from "@/application/governance/index.js";

export function formatFinalReview({
  report,
}: Pick<FinalReviewConfirmationRequest, "report">) {
  const result = report.facts.finalResult;
  const failed = report.facts.assignments.filter(
    ({ status }) => status !== "completed"
  );
  return [
    "Final Review",
    `Goal: ${report.facts.goal.objective}`,
    `Result Review: ${report.review?.status ?? "unavailable"}`,
    report.review?.summary,
    report.review?.failure && `Result Review failure: ${report.review.failure}`,
    `Integration: ${result?.status ?? "unavailable"}`,
    `Verification: ${result?.verification?.passed ? "passed" : "no final write verification"}`,
    `Changed files: ${result?.changedPaths?.join(", ") || "none reported"}`,
    ...failed.map(({ id, status }) => `Assignment ${id}: ${status}`),
    `CEO assessment: ${report.evaluation.status === "evaluated" ? report.evaluation.summary : `${report.evaluation.reason} (${report.evaluation.failure})`}`,
    report.review?.referenceIssue &&
      `Result Review reference: ${report.review.referenceIssue.code} at findings[${report.review.referenceIssue.findingIndex}]${report.review.referenceIssue.evidenceIndex === undefined ? "" : `.evidence[${report.review.referenceIssue.evidenceIndex}]`}`,
    report.evaluation.status === "blocked" &&
      report.evaluation.referenceIssue &&
      `CEO reference: ${report.evaluation.referenceIssue.code} at findings[${report.evaluation.referenceIssue.findingIndex}].sourceIds[${report.evaluation.referenceIssue.sourceIndex}]`,
    `Handover readiness: ${report.readiness}`,
    ...(report.evaluation.status === "evaluated"
      ? report.evaluation.findings.map(
          ({ kind, description }) => `${kind}: ${description}`
        )
      : []),
    ...report.limitations.map((item) => `Limitation: ${item}`),
  ]
    .filter(Boolean)
    .join("\n");
}
