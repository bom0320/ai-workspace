import type { ResultReview } from "../data-flow/output.js";

export type ResultReviewContext = {
  requirements: {
    id: string;
    text: string;
    workItemId?: string;
    assignmentId?: string;
  }[];
  evidence: (ResultReview["sources"][number] & { content: unknown })[];
  limitations: string[];
  observations?: ResultReview["observations"];
};

export type ResultReviewAgentContext = Omit<
  ResultReviewContext,
  "requirements"
> & {
  requirements: (ResultReviewContext["requirements"][number] & {
    eligibleSourceIds: string[];
  })[];
};

export type ResultReviewAgent = (
  context: ResultReviewAgentContext
) => Promise<unknown>;
