export type WorkflowTermination = {
  stage: string;
  status: "finished" | "blocked" | "failed" | "rejected" | "deferred";
  reason?: string;
};

export type GoalStatus = "satisfied" | "unsatisfied" | "undetermined";
export type AcceptanceStatus =
  "accepted" | "rejected" | "deferred" | "unresolved";

export type OrganizationOutcome = {
  termination: WorkflowTermination;
  goalStatus: GoalStatus;
  acceptance: AcceptanceStatus;
  phaseB: "not-started" | "started";
  elapsedMs: { total: number; phaseA?: number; phaseB?: number };
};
