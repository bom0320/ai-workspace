import {
  CeoEvaluationContextError,
  prepareExecutiveReportContext,
} from "@/application/governance/index.js";
import { validateCeoEvaluation } from "@/application/management/evaluation/ceo-evaluation/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import {
  executiveReportInputSchema,
  type ExecutiveReportInput,
} from "../data-flow/input.js";
import type { ExecutiveReport } from "../data-flow/output.js";

export function buildExecutiveReport(
  input: ExecutiveReportInput
): ExecutiveReport {
  const parsed = executiveReportInputSchema.safeParse(input);
  if (!parsed.success)
    return {
      status: "blocked",
      failure: "invalid-input",
      reason: "Invalid executive reporting input.",
    };
  const { ceoEvaluation: evaluation, ...subject } = parsed.data;
  const reviewDigest = governanceDigest(subject.resultReview);
  const evaluationFailure =
    evaluation.status === "blocked" ? evaluation.failure : undefined;
  if (
    subject.resultReview.planId !== subject.planId ||
    evaluation.planId !== subject.planId ||
    evaluation.reviewDigest !== reviewDigest
  )
    return {
      status: "blocked",
      failure: "binding",
      reason: "Plan, Result Review and CEO Evaluation bindings differ.",
    };

  let prepared: ReturnType<typeof prepareExecutiveReportContext>;
  try {
    prepared = prepareExecutiveReportContext(
      subject,
      evaluation.status === "blocked"
    );
  } catch (error) {
    return {
      status: "blocked",
      failure:
        error instanceof CeoEvaluationContextError ? error.failure : "source",
      reason:
        "Report evidence or its current sharing authority could not be verified.",
      ...(evaluationFailure && { evaluationFailure }),
    };
  }
  const { context, finalSummary, finalArtifactIssue, reviewIssue } = prepared;
  const contextDigest = governanceDigest(context);
  if (evaluation.status === "evaluated") {
    try {
      if (evaluation.contextDigest !== contextDigest) throw new Error();
      validateCeoEvaluation(evaluation, context);
    } catch {
      return {
        status: "blocked",
        failure: "binding",
        reason:
          "CEO Evaluation no longer matches its verified lifecycle context.",
      };
    }
  }

  const { resultReview, ...facts } = context;
  return {
    status: "reported",
    binding: {
      planId: subject.planId,
      reviewDigest,
      evaluationDigest: governanceDigest(evaluation),
      contextDigest,
    },
    facts: { ...facts, finalResult: finalSummary, finalArtifactIssue },
    ...(!reviewIssue && { review: resultReview }),
    evaluation,
    readiness:
      evaluation.status === "evaluated" ? evaluation.readiness : "undetermined",
    limitations: [
      ...new Set([
        ...context.limitations,
        ...(evaluation.status === "evaluated" ? evaluation.limitations : []),
        ...(reviewIssue ? [`Result Review withheld: ${reviewIssue}.`] : []),
        ...(finalArtifactIssue
          ? ["The final artifact could not be verified."]
          : []),
        ...(finalSummary?.changedPathsWithheld
          ? ["Some changed paths are outside the report sharing scope."]
          : []),
      ]),
    ],
  };
}
