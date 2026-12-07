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

export type ResultReviewAgent = (
  context: ResultReviewContext
) => Promise<unknown>;
