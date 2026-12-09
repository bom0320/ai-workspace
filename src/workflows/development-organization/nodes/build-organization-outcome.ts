import type { OrganizationOutcome } from "../contracts/organization-outcome.js";
import type {
  OrganizationNodeInput,
  OrganizationNodeOutput,
} from "../data-flow.js";

export function buildOrganizationOutcome(
  state: OrganizationNodeInput<"organization-outcome">
): OrganizationNodeOutput<"organization-outcome"> {
  const end = performance.now();
  const start = state.startedAt ?? end;
  const phaseA = state.phaseA?.termination;
  const termination: OrganizationOutcome["termination"] = state.termination ??
    state.phaseB?.termination ??
    (phaseA?.status === "finished"
      ? {
          stage: phaseA.stage,
          status: "blocked",
          reason: "Joint direction and execution approval was not completed.",
        }
      : phaseA) ?? {
      stage: "organization-outcome",
      status: "failed",
      reason: "No phase outcome was available.",
    };
  return {
    outcome: {
      termination,
      acceptance: state.phaseB?.acceptance ?? "unresolved",
      goalStatus: state.phaseB?.goalStatus ?? "undetermined",
      phaseB: state.handoff ? "started" : "not-started",
      elapsedMs: {
        total: Math.round(end - start),
        ...(state.phaseAEndedAt !== undefined && {
          phaseA: Math.round(state.phaseAEndedAt - start),
        }),
        ...(state.phaseBStartedAt !== undefined && {
          phaseB: Math.round(end - state.phaseBStartedAt),
        }),
      },
    },
  };
}
