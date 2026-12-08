import {
  assessmentAreas,
  type CeoLifecycleAssessment,
  type CeoEvaluationReference,
} from "../../data-flow/output.js";
import type { CeoEvaluationContext } from "../../protocol/ceo-evaluation.js";

const anchors = {
  goalAlignment: ["goal", "approval", "decomposition", "review"],
  decisionQuality: ["analysis", "comparison", "synthesis"],
  organizationalEffectiveness: [
    "staffing",
    "decomposition",
    "plan",
    "integration",
  ],
  executionEfficiency: ["metrics"],
  governanceAndRisk: ["approval", "governance", "execution", "review"],
  outcomeReadiness: ["execution", "integration", "review"],
};

export function validateCeoEvaluation(
  evaluation: CeoLifecycleAssessment,
  context: CeoEvaluationContext
) {
  const review = context.resultReview;
  const validateReferences = (references: CeoEvaluationReference[]) => {
    const seen = new Set<string>();
    return references.map((reference) => {
      const key = JSON.stringify(reference);
      if (seen.has(key)) throw new Error("Duplicate lifecycle reference.");
      seen.add(key);
      if (reference.kind === "lifecycle") {
        const source = context.sources.find(
          ({ id }) => id === reference.sourceId
        );
        if (!source) throw new Error("Unknown lifecycle source.");
        return { category: source.category, availability: source.availability };
      }
      const source =
        reference.kind === "finding"
          ? review.findings.find(
              ({ requirementId }) => requirementId === reference.requirementId
            )
          : reference.kind === "observation"
            ? review.observations?.[reference.index]
            : review.sources.find(({ id }) => id === reference.sourceId);
      if (!source) throw new Error("Unknown Result Review reference.");
      const evidenceIds =
        "evidence" in source
          ? source.evidence.map(({ sourceId }) => sourceId)
          : "sourceId" in source && source.sourceId
            ? [source.sourceId]
            : [];
      const verified =
        ("digest" in source && !!source.digest) ||
        evidenceIds.some((id) =>
          review.sources.some((item) => item.id === id && item.digest)
        );
      return {
        category: "review",
        availability: verified ? "available" : "limited",
      };
    });
  };

  for (const area of assessmentAreas) {
    const assessment = evaluation.assessments[area];
    const evidence = validateReferences(assessment.references);
    if (
      assessment.status !== "undetermined" &&
      !evidence.some(
        ({ category, availability }) =>
          anchors[area].includes(category) &&
          availability !== "unavailable" &&
          (assessment.status === "concern" || availability === "available")
      )
    )
      throw new Error(
        "Definitive assessment lacks relevant lifecycle evidence."
      );
    if (
      assessment.status === "concern" &&
      !evaluation.findings.some(
        (finding) => finding.area === area && finding.kind !== "achievement"
      )
    )
      throw new Error("Concern requires a corresponding finding.");
  }
  for (const finding of evaluation.findings) {
    const evidence = validateReferences(finding.references);
    if (
      !evidence.some(
        ({ category, availability }) =>
          anchors[finding.area].includes(category) &&
          availability !== "unavailable"
      )
    )
      throw new Error("Finding lacks relevant lifecycle evidence.");
    if (
      finding.blocksReadiness &&
      (finding.kind === "achievement" ||
        evaluation.assessments[finding.area].status !== "concern" ||
        evaluation.readiness !== "not-ready")
    )
      throw new Error("Blocking finding contradicts the lifecycle assessment.");
  }
  for (const lesson of evaluation.lessonsLearned)
    if (
      !validateReferences(lesson.references).some(
        ({ availability }) => availability !== "unavailable"
      )
    )
      throw new Error("Lesson lacks recorded evidence.");

  if (
    evaluation.readiness === "ready-for-review" &&
    (!context.canComplete ||
      evaluation.assessments.outcomeReadiness.status !== "satisfactory")
  )
    throw new Error(
      "Readiness requires verified completion and a satisfactory outcome assessment."
    );
}
