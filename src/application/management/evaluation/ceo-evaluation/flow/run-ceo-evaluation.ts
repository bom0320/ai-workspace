import { governanceDigest } from "@/services/governance-records/index.js";
import {
  CeoEvaluationContextError,
  prepareCeoEvaluationContext,
} from "@/application/governance/index.js";
import {
  ceoEvaluationTimeoutMs,
  CeoEvaluationTimeoutError,
  invokeCeoEvaluation,
} from "../agent/invoke-ceo-evaluation.js";
import {
  ceoEvaluationInputSchema,
  type CeoEvaluationInput,
} from "../data-flow/input.js";
import {
  ceoLifecycleAssessmentSchema,
  type CeoEvaluation,
} from "../data-flow/output.js";
import type {
  CeoEvaluationAgent,
  CeoEvaluationContext,
} from "../protocol/ceo-evaluation.js";
import { validateCeoEvaluation } from "./validation/validate-ceo-evaluation.js";

export async function runCeoEvaluation(
  input: CeoEvaluationInput,
  agent: CeoEvaluationAgent = invokeCeoEvaluation
): Promise<CeoEvaluation> {
  const parsed = ceoEvaluationInputSchema.safeParse(input);
  if (!parsed.success)
    return {
      status: "blocked",
      failure: "invalid-input",
      reason: "CEO Evaluation input is invalid.",
    };
  const { planId, resultReview } = parsed.data;
  const reviewDigest = governanceDigest(resultReview);
  const blocked = (
    failure: Extract<CeoEvaluation, { status: "blocked" }>["failure"],
    reason: string
  ): CeoEvaluation => ({
    status: "blocked",
    failure,
    reason,
    planId,
    reviewDigest,
  });
  if (
    resultReview.planId !== planId ||
    resultReview.failure === "source" ||
    resultReview.failure === "artifact"
  )
    return blocked(
      resultReview.failure === "artifact" ? "artifact" : "source",
      "Result Review provenance could not be established."
    );
  if (resultReview.failure === "sharing-authority")
    return blocked(
      "sharing-authority",
      "Result Review is outside the current sharing authority."
    );
  if (!resultReview.inputDigest)
    return blocked(
      "insufficient-review",
      "Result Review has no verified input binding."
    );
  let context: CeoEvaluationContext;
  try {
    context = prepareCeoEvaluationContext(parsed.data);
  } catch (error) {
    const failure =
      error instanceof CeoEvaluationContextError ? error.failure : "source";
    return blocked(
      failure,
      "Result Review sources or sharing authority could not be verified."
    );
  }
  if (Buffer.byteLength(JSON.stringify(context), "utf8") > 128 * 1024)
    return blocked(
      "context-limit",
      "CEO Evaluation context exceeds its size limit."
    );
  const originalIds = new Map<string, string>();
  const agentContext = {
    ...context,
    sources: context.sources.map((source, index) => {
      const id = `L${index + 1}`;
      originalIds.set(id, source.id);
      return { ...source, id };
    }),
  };
  let result: unknown;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    result = await Promise.race([
      agent(structuredClone(agentContext)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new CeoEvaluationTimeoutError()),
          ceoEvaluationTimeoutMs
        );
      }),
    ]);
  } catch (error) {
    return error instanceof CeoEvaluationTimeoutError
      ? blocked("timeout", "CEO Evaluation timed out.")
      : blocked("agent", "CEO Evaluation agent failed.");
  } finally {
    clearTimeout(timer);
  }
  if (typeof result === "string") {
    try {
      result = JSON.parse(result);
    } catch {
      return blocked("malformed-json", "CEO Evaluation did not return JSON.");
    }
  }
  const parsedEvaluation = ceoLifecycleAssessmentSchema.safeParse(result);
  if (!parsedEvaluation.success)
    return blocked(
      "invalid-schema",
      "CEO Evaluation did not match its output schema."
    );
  const evaluation = parsedEvaluation.data;
  const issue = validateCeoEvaluation(evaluation, agentContext);
  if (issue)
    return {
      ...blocked(
        issue.failure,
        "CEO Evaluation findings could not be supported by the cited sources."
      ),
      ...(issue.referenceIssue && { referenceIssue: issue.referenceIssue }),
    };
  return {
    ...evaluation,
    findings: evaluation.findings.map((finding) => ({
      ...finding,
      sourceIds: finding.sourceIds.map((id) => originalIds.get(id)!),
    })),
    limitations: [
      ...new Set([...context.limitations, ...evaluation.limitations]),
    ],
    status: "evaluated",
    contextDigest: governanceDigest(context),
    planId,
    reviewDigest,
  };
}
