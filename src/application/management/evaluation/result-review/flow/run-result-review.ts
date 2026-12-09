import { governanceDigest } from "@/services/governance-records/index.js";
import {
  prepareResultReviewContext,
  ResultReviewArtifactError,
} from "@/application/governance/index.js";
import {
  invokeResultReview,
  ResultReviewTimeoutError,
  resultReviewTimeoutMs,
} from "../agent/invoke-result-review.js";
import {
  resultReviewInputSchema,
  type ResultReviewInput,
} from "../data-flow/input.js";
import {
  resultReviewAssessmentSchema,
  resultReviewSchema,
  type ResultReview,
} from "../data-flow/output.js";
import type { ResultReviewAgent } from "../protocol/result-review.js";
import {
  prepareResultReviewAgentContext,
  validateResultReviewReferences,
} from "./validation/validate-result-review-references.js";

export async function runResultReview(
  input: ResultReviewInput,
  agent: ResultReviewAgent = invokeResultReview
): Promise<ResultReview> {
  const parsed = resultReviewInputSchema.safeParse(input);
  const failure = (
    reason: NonNullable<ResultReview["failure"]>,
    summary: string,
    binding?: Pick<
      ResultReview,
      "inputDigest" | "sources" | "observations" | "shareScopeDigest"
    >
  ): ResultReview => ({
    status: "undetermined",
    summary,
    failure: reason,
    findings: [],
    uncertainties: [summary],
    planId: parsed.data?.planId,
    sources: [],
    ...binding,
  });
  if (!parsed.success)
    return failure("invalid-input", "Result Review input is invalid.");

  let prepared: ReturnType<typeof prepareResultReviewContext>;
  try {
    prepared = prepareResultReviewContext(parsed.data);
  } catch (error) {
    return error instanceof ResultReviewArtifactError
      ? failure(
          "artifact",
          "Execution or integration artifacts could not be verified."
        )
      : failure(
          "source",
          "The review subject could not be established from Governance records."
        );
  }
  const { context, inputDigest, sharingAuthorized } = prepared;
  const binding = {
    inputDigest,
    shareScopeDigest: governanceDigest(
      [...new Set(parsed.data.sharePaths ?? [])].sort()
    ),
    observations: context.observations,
    sources: context.evidence.map(({ content, ...reference }) => reference),
  };
  if (!sharingAuthorized)
    return failure(
      "sharing-authority",
      "Recorded history is available, but current authority does not permit sharing it with the reviewer.",
      binding
    );
  const maxContextBytes = 128 * 1024;
  if (
    Buffer.byteLength(JSON.stringify(context), "utf8") > maxContextBytes ||
    context.requirements.length > 512
  )
    return failure(
      "context-limit",
      "Verified review context exceeds the review budget.",
      binding
    );
  if (
    !context.evidence.some(
      ({ kind, content }) =>
        kind === "analysis" ||
        kind === "change" ||
        (kind === "execution" &&
          (content as { status?: string }).status === "failed")
    )
  )
    return {
      ...failure(
        "insufficient-evidence",
        "No shareable analysis, changes or verified execution failures are available.",
        binding
      ),
      uncertainties: context.limitations.length
        ? context.limitations.slice(0, 128)
        : ["No substantive evidence is available."],
    };

  const agentContext = prepareResultReviewAgentContext(context);
  if (Buffer.byteLength(JSON.stringify(agentContext), "utf8") > maxContextBytes)
    return failure(
      "context-limit",
      "Verified review context exceeds the review budget.",
      binding
    );

  let response: unknown;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    response = await Promise.race([
      agent(structuredClone(agentContext)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new ResultReviewTimeoutError()),
          resultReviewTimeoutMs
        );
      }),
    ]);
  } catch (error) {
    return error instanceof ResultReviewTimeoutError
      ? failure("timeout", "The Result Review timed out.", binding)
      : failure("agent", "The Result Review agent failed.", binding);
  } finally {
    clearTimeout(timer);
  }
  if (typeof response === "string") {
    try {
      response = JSON.parse(response);
    } catch {
      return failure(
        "malformed-json",
        "Result Review did not return JSON.",
        binding
      );
    }
  }
  const parsedAssessment = resultReviewAssessmentSchema.safeParse(response);
  if (!parsedAssessment.success)
    return failure(
      "invalid-schema",
      "Result Review did not match its output schema.",
      binding
    );
  const assessment = parsedAssessment.data;
  const validated = validateResultReviewReferences(
    assessment,
    context,
    "derive"
  );
  if (validated.failure)
    return {
      ...failure(
        validated.failure,
        "Result Review findings do not match the requirements and evidence.",
        binding
      ),
      ...(validated.failure === "invalid-reference" && {
        referenceIssue: validated.referenceIssue,
      }),
    };
  if (assessment.status === "satisfied" && context.limitations.length > 0)
    return {
      ...failure(
        "insufficient-evidence",
        "The available evidence does not establish complete satisfaction.",
        binding
      ),
      uncertainties: context.limitations.slice(0, 128),
    };
  const review = resultReviewSchema.safeParse({
    ...assessment,
    findings: validated.findings,
    planId: parsed.data.planId,
    ...binding,
    uncertainties: [
      ...new Set([...context.limitations, ...assessment.uncertainties]),
    ].slice(0, 128),
  });
  return review.success
    ? review.data
    : failure(
        "invalid-schema",
        "Result Review could not be composed with the verified evidence.",
        binding
      );
}
