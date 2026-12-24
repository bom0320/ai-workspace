import { lstatSync } from "node:fs";
import { join } from "node:path";

import type { TaskContract } from "@/contracts/specialist/task-contract.js";
import { collectChangedPaths } from "@/services/evidence/index.js";
import { checkScope } from "@/services/scope/index.js";
import { addExecutionFailure, type ExecutionState } from "../../model/state.js";

export function collectChangedPathsEvidence(
  state: ExecutionState,
  workspaceRoot: string,
  baseCommit: string
): boolean {
  try {
    state.evidence.changedPaths = collectChangedPaths(
      workspaceRoot,
      baseCommit
    );

    return true;
  } catch (error) {
    addExecutionFailure(state, "evidence", error);
    return false;
  }
}

export function checkExecutionScope(
  task: TaskContract,
  state: ExecutionState,
  workspaceRoot: string,
  baseCommit: string
): boolean {
  if (!collectChangedPathsEvidence(state, workspaceRoot, baseCommit)) {
    return false;
  }

  const scope = checkScope(
    state.evidence.changedPaths ?? [],
    task.allowedPaths,
    task.forbiddenPaths
  );

  state.scope = scope;

  if (scope.passed) {
    try {
      for (const path of state.evidence.changedPaths ?? []) {
        const parts = path.split("/");
        let target = workspaceRoot;
        for (const [index, part] of parts.entries()) {
          target = join(target, part);
          const entry = lstatSync(target, { throwIfNoEntry: false });
          if (!entry) break; // A recorded deletion has no working file.
          if (
            index === parts.length - 1 ? !entry.isFile() : !entry.isDirectory()
          )
            throw new Error(
              `Changed path is not a regular workspace file: ${path}`
            );
        }
      }
      return true;
    } catch (error) {
      addExecutionFailure(state, "scope", error);
      return false;
    }
  }

  const alreadyRecorded = state.failures.some(
    (failure) => failure.stage === "scope"
  );

  if (!alreadyRecorded) {
    state.failures.push({
      stage: "scope",
      message: `Scope violations: ${scope.violations.join(", ")}`,
    });
  }

  return false;
}
