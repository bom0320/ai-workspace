import {
  ceoFindingSourceCategories,
  type CeoLifecycleAssessment,
} from "../../data-flow/output.js";
import type { CeoEvaluationContext } from "../../protocol/ceo-evaluation.js";

export function validateCeoEvaluation(
  evaluation: CeoLifecycleAssessment,
  context: CeoEvaluationContext
) {
  const sources = new Map(context.sources.map((source) => [source.id, source]));
  for (const [
    findingIndex,
    { sourceIds, kind, area },
  ] of evaluation.findings.entries()) {
    const seen = new Set<string>();
    for (const [sourceIndex, id] of sourceIds.entries()) {
      const code = !sources.has(id)
        ? "unknown-source"
        : seen.has(id)
          ? "duplicate-source"
          : undefined;
      if (code)
        return {
          failure: "invalid-reference" as const,
          referenceIssue: { code, findingIndex, sourceIndex } as const,
        };
      seen.add(id);
    }
    const evidence = sourceIds.map((id) => sources.get(id)!);
    if (
      !evidence.some(
        ({ availability, category }) =>
          ceoFindingSourceCategories[area].includes(category) &&
          (kind === "achievement"
            ? availability === "available"
            : availability !== "unavailable")
      )
    )
      return { failure: "insufficient-evidence" as const };
  }
}
