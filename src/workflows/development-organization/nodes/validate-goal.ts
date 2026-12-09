import { realpathSync } from "node:fs";
import type {
  OrganizationNodeInput,
  OrganizationNodeOutput,
} from "../data-flow.js";

export function validateGoal({
  goal,
  repositoryPath,
}: OrganizationNodeInput<"validate-goal">): OrganizationNodeOutput<"validate-goal"> {
  const reset = {
    outcome: undefined,
    phaseA: undefined,
    phaseB: undefined,
    handoff: undefined,
    phaseAEndedAt: undefined,
    phaseBStartedAt: undefined,
    termination: undefined,
    startedAt: performance.now(),
  };
  try {
    const root = realpathSync(repositoryPath);
    if (realpathSync(goal.targetRepository) === root)
      return { ...reset, repositoryPath: root };
  } catch {
    // Treat inaccessible paths the same as a Goal targeting a different repository.
  }
  return {
    ...reset,
    termination: {
      stage: "validate-goal",
      status: "blocked",
      reason:
        "Goal and workflow repository must refer to the same accessible directory.",
    },
  };
}
