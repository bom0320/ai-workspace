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
  for (const { sourceIds, kind, area } of evaluation.findings) {
    if (
      new Set(sourceIds).size !== sourceIds.length ||
      sourceIds.some((id) => !sources.has(id))
    )
      return "invalid-reference";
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
      return "insufficient-evidence";
  }
}
