import type { prepareExecutiveReportContext } from "@/application/governance/index.js";
import type {
  CeoEvaluation,
  CeoEvaluationContext,
} from "@/application/management/evaluation/ceo-evaluation/index.js";

export type ExecutiveReport =
  | {
      status: "reported";
      binding: {
        planId: string;
        reviewDigest: string;
        evaluationDigest: string;
        contextDigest: string;
      };
      facts: Omit<CeoEvaluationContext, "resultReview"> & {
        finalResult?: ReturnType<
          typeof prepareExecutiveReportContext
        >["finalSummary"];
        finalArtifactIssue: boolean;
      };
      review?: CeoEvaluationContext["resultReview"];
      evaluation: CeoEvaluation;
      readiness: "ready-for-review" | "not-ready" | "undetermined";
      limitations: string[];
    }
  | {
      status: "blocked";
      failure:
        | "invalid-input"
        | "binding"
        | "source"
        | "artifact"
        | "sharing-authority";
      reason: string;
      evaluationFailure?: Extract<
        CeoEvaluation,
        { status: "blocked" }
      >["failure"];
    };
