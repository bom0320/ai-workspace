import type { ResultReview } from "../../data-flow/output.js";
import type { ResultReviewContext } from "../../protocol/result-review.js";

export function validateResultReviewReferences(
  review: Pick<ResultReview, "status" | "findings">,
  context: ResultReviewContext
) {
  const requirements = new Map(
    context.requirements.map((requirement) => [requirement.id, requirement])
  );
  const sources = new Map(
    context.evidence.map((source) => [source.id, source])
  );
  const covered = new Set<string>();
  for (const finding of review.findings) {
    const requirement = requirements.get(finding.requirementId);
    if (
      !requirement ||
      covered.has(finding.requirementId) ||
      requirement.workItemId !== finding.workItemId ||
      requirement.assignmentId !== finding.assignmentId
    )
      throw new Error("Invalid Result Review requirement reference.");
    covered.add(finding.requirementId);
    const seen = new Set<string>();
    const evidence = finding.evidence.map(({ sourceId }) => {
      const source = sources.get(sourceId);
      if (
        !source ||
        seen.has(sourceId) ||
        (finding.workItemId && source.workItemId !== finding.workItemId) ||
        (finding.assignmentId && source.assignmentId !== finding.assignmentId)
      )
        throw new Error("Invalid Result Review evidence reference.");
      seen.add(sourceId);
      return source;
    });
    if (
      (finding.status === "satisfied" &&
        !evidence.some(
          ({ kind }) => kind === "analysis" || kind === "change"
        )) ||
      (finding.status === "unsatisfied" &&
        !evidence.some(
          ({ kind }) =>
            kind === "analysis" || kind === "change" || kind === "execution"
        ))
    )
      throw new Error("Result Review finding lacks supporting evidence.");
  }
  const unsatisfied = review.findings.some(
    ({ status }) => status === "unsatisfied"
  );
  if (
    (review.status === "unsatisfied") !== unsatisfied ||
    (review.status === "satisfied" &&
      (covered.size !== requirements.size ||
        review.findings.some(({ status }) => status !== "satisfied")))
  )
    throw new Error("Result Review status does not match findings.");
}
