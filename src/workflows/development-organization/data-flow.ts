import type { DevelopmentOrganizationState } from "./state.js";

const organizationDataFlow = {
  "validate-goal": {
    input: ["goal", "repositoryPath"],
    output: [
      "repositoryPath",
      "outcome",
      "phaseA",
      "phaseB",
      "handoff",
      "phaseAEndedAt",
      "phaseBStartedAt",
      "termination",
      "startedAt",
    ],
  },
  "phase-a": {
    input: ["goal", "repositoryPath"],
    output: ["phaseA", "phaseAEndedAt"],
  },
  "verify-handoff": {
    input: ["goal", "repositoryPath", "phaseA"],
    output: ["handoff", "phaseBStartedAt", "termination"],
  },
  "phase-b": { input: ["handoff"], output: ["phaseB"] },
  "organization-outcome": {
    input: [
      "termination",
      "phaseA",
      "phaseB",
      "handoff",
      "startedAt",
      "phaseAEndedAt",
      "phaseBStartedAt",
    ],
    output: ["outcome"],
  },
} as const satisfies Record<
  string,
  {
    input: readonly (keyof DevelopmentOrganizationState)[];
    output: readonly (keyof DevelopmentOrganizationState)[];
  }
>;

type DataFlow = typeof organizationDataFlow;
export type OrganizationNodeInput<Node extends keyof DataFlow> = Pick<
  DevelopmentOrganizationState,
  DataFlow[Node]["input"][number]
>;
export type OrganizationNodeOutput<Node extends keyof DataFlow> = Partial<
  Pick<DevelopmentOrganizationState, DataFlow[Node]["output"][number]>
>;
