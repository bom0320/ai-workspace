import type { GoalSpec } from "@/contracts/goal.js";
import type { ResultReview } from "@/application/management/evaluation/result-review/index.js";

export type CeoEvaluationContext = {
  goal: Omit<GoalSpec, "targetRepository">;
  approvedDirection: string;
  workItems: {
    id: string;
    objective: string;
    deliverable: string;
    dependsOn: string[];
  }[];
  assignments: {
    id: string;
    workItemId: string;
    specialistId: string;
    objective: string;
    deliverable: string;
    dependsOn: string[];
    status: "pending" | "prepared" | "in-progress" | "completed" | "failed";
  }[];
  resultReview: ResultReview;
  finalStatus?: "read-integrated" | "write-integrated";
  canComplete: boolean;
  delegation: {
    expiresAt: string;
    remainingExecutions: number;
    maxTimeoutMs: number;
    readScopeCount: number;
    writeScopeCount: number;
  };
};

export type CeoEvaluationAgent = (
  context: CeoEvaluationContext
) => Promise<unknown>;
