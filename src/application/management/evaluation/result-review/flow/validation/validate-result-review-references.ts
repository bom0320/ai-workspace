import type { ResultReview } from "../../data-flow/output.js";
import type {
  ResultReviewAgentContext,
  ResultReviewContext,
} from "../../protocol/result-review.js";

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

function matchesEvidenceScope(
  { workItemId, assignmentId }: ResultReviewContext["requirements"][number],
  source: ResultReview["sources"][number]
) {
  return (
    (!workItemId || source.workItemId === workItemId) &&
    (!assignmentId || source.assignmentId === assignmentId)
  );
}

export function prepareResultReviewAgentContext(
  context: ResultReviewContext
): ResultReviewAgentContext {
  return {
    ...context,
    requirements: context.requirements.map((requirement) => ({
      ...requirement,
      eligibleSourceIds: context.evidence
        .filter((source) => matchesEvidenceScope(requirement, source))
        .map(({ id }) => id),
    })),
  };
}

export function validateResultReviewReferences(
  review: Pick<ResultReview, "status" | "findings">,
  context: {
    requirements: ResultReviewContext["requirements"];
    evidence: ResultReview["sources"];
  },
  scope: "derive" | "verify"
) {
  const requirements = new Map(
    context.requirements.map((requirement) => [requirement.id, requirement])
  );
  const sources = new Map(
    context.evidence.map((source) => [source.id, source])
  );
  const covered = new Set<string>();
  const findings: ResultReview["findings"] = [];
  const invalidReference = (
    code: NonNullable<ResultReview["referenceIssue"]>["code"],
    findingIndex: number,
    evidenceIndex?: number
  ) => ({
    failure: "invalid-reference" as const,
    referenceIssue: {
      code,
      findingIndex,
      ...(evidenceIndex !== undefined && { evidenceIndex }),
    },
  });
  for (const [findingIndex, finding] of review.findings.entries()) {
    const requirement = requirements.get(finding.requirementId);
    if (!requirement)
      return invalidReference("unknown-requirement", findingIndex);
    if (covered.has(finding.requirementId))
      return invalidReference("duplicate-requirement", findingIndex);
    const { workItemId, assignmentId } = requirement;
    if (
      scope === "verify" &&
      (workItemId !== finding.workItemId ||
        assignmentId !== finding.assignmentId)
    )
      return invalidReference("requirement-scope", findingIndex);
    covered.add(finding.requirementId);
    const seen = new Set<string>();
    const evidence: ResultReview["sources"] = [];
    for (const [evidenceIndex, { sourceId }] of finding.evidence.entries()) {
      const source = sources.get(sourceId);
      if (!source)
        return invalidReference(
          "unknown-evidence",
          findingIndex,
          evidenceIndex
        );
      if (seen.has(sourceId))
        return invalidReference(
          "duplicate-evidence",
          findingIndex,
          evidenceIndex
        );
      if (!matchesEvidenceScope(requirement, source))
        return invalidReference("evidence-scope", findingIndex, evidenceIndex);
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
      return { failure: "insufficient-evidence" as const };
    findings.push({ ...finding, workItemId, assignmentId });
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
    return { failure: "inconsistent-assessment" as const };
  return { findings };
}
