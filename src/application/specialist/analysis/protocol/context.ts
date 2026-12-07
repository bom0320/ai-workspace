import type { TaskContract } from "@/contracts/specialist/task-contract.js";
import type { AgentDecision } from "./decision.js";
import type { GoalSpec } from "@/contracts/goal.js";
import type { InspectedFile } from "@/contracts/repository/inspected-file.js";

export type SpecialistContext = {
  goal: GoalSpec;
  // Concrete objective of the approved v4 Assignment, when supplied.
  assignmentObjective?: string;
  repositoryCommitSha: string;
  files: InspectedFile[];
};

export type CollaborativeSpecialistContext = SpecialistContext & {
  analysisEvidence?: Pick<
    AgentDecision["evidence"][number],
    "path" | "lineStart" | "lineEnd"
  >[];
  repositoryFiles?: { path: string; size: number }[];
  assignmentObjective: string;
  approvedDirection: string;
  workItem: {
    id: string;
    objective: string;
    deliverable: string;
  };
  assignmentDeliverable: string;
  assignmentPredecessorResults: AssignmentDependencyResult[];
  workItemPredecessorResults?: WorkItemPredecessorResult[];
};

export type WorkItemPredecessorResult = {
  workItemId: string;
  digest: string;
  assignmentResults: AssignmentPredecessorResult[];
};

export type AssignmentPredecessorResult =
  ReadAssignmentPredecessorResult | WriteAssignmentPredecessorResult;

export type AssignmentDependencyResult =
  | (AssignmentPredecessorResult & { dependencyKind: "direct" })
  | (WriteAssignmentPredecessorResult & { dependencyKind: "transitive" });

export type ReadAssignmentPredecessorResult = {
  status: "read-completed";
  assignmentId: string;
  invocationId: string;
  decision: AgentDecision;
  resultDigest: string;
  repositoryCommitSha: string;
};

export type WriteAssignmentPredecessorResult = {
  status: "write-completed";
  assignmentId: string;
  workItemId: string;
  invocationId: string;
  resultDigest: string;
  taskContractBinding: string;
  baseCommitSha: string;
  sources: { invocationId: string; resultDigest: string }[];
  patchDigest: string;
  task: TaskContract;
  evidence: {
    changedPaths: string[];
    approvedVerification: string[];
    verificationPassed: boolean;
  };
  workerOutput: "withheld-unscoped";
};
