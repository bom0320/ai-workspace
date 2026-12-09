import type { ResultReview } from "../../data-flow/output.js";
import type { ResultReviewContext } from "../../protocol/result-review.js";

export function distinctReviewRequirements(
  requirements: ResultReviewContext["requirements"]
) {
  const seen = new Set<string>();
  return requirements.filter(({ id, text, workItemId, assignmentId }) => {
    if (id.startsWith("constraint:") || id.includes(":criterion:")) return true;
    const key = JSON.stringify([workItemId, assignmentId, text.trim()]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function validateResultReviewReferences(
  review: Pick<ResultReview, "status" | "findings">,
  context: {
    requirements: ResultReviewContext["requirements"];
    evidence: ResultReview["sources"];
  }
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
      return "invalid-reference";
    covered.add(finding.requirementId);
    const seen = new Set<string>();
    const evidence: ResultReview["sources"] = [];
    for (const { sourceId } of finding.evidence) {
      const source = sources.get(sourceId);
      if (
        !source ||
        seen.has(sourceId) ||
        (finding.workItemId && source.workItemId !== finding.workItemId) ||
        (finding.assignmentId && source.assignmentId !== finding.assignmentId)
      )
        return "invalid-reference";
      seen.add(sourceId);
      evidence.push(source);
    }
    const supportsConstraint = (source: ResultReview["sources"][number]) =>
      requirement.id.startsWith("constraint:") &&
      !!source.digest &&
      ["governance", "execution", "integration"].includes(source.kind);
    if (
      (finding.status === "satisfied" &&
        !evidence.some(
          (source) =>
            source.kind === "analysis" ||
            source.kind === "change" ||
            supportsConstraint(source)
        )) ||
      (finding.status === "unsatisfied" &&
        !evidence.some(
          (source) =>
            source.kind === "analysis" ||
            source.kind === "change" ||
            source.kind === "execution" ||
            supportsConstraint(source)
        ))
    )
      return "insufficient-evidence";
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
    return "inconsistent-assessment";
}
