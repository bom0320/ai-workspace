export type OrganizationOutcome = {
  termination: {
    stage: string;
    status: "finished" | "blocked" | "failed" | "rejected" | "deferred";
    reason?: string;
  };
  goalStatus: "satisfied" | "unsatisfied" | "undetermined";
  acceptance: "accepted" | "rejected" | "deferred" | "unresolved";
  phaseB: "not-started" | "started";
  elapsedMs: { total: number; phaseA?: number; phaseB?: number };
};
