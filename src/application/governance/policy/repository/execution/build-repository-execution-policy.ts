import type { PathScope } from "@/contracts/repository/context-access-policy.js";
import { isContextScopeContained } from "@/services/repository-inspection/index.js";
import { executionDefaults } from "../../organization/execution-defaults.js";
import {
  executionSystemPolicySchema,
  scopedExecutionBoundsSchema,
} from "./repository-execution-policy.js";

export function buildRepositoryExecutionPolicy(
  readScopes: PathScope[],
  trackedFiles: ReadonlySet<string>
) {
  // The initializer supplies safe regular files from the confirmed Snapshot.
  const writeScopes = [...trackedFiles]
    .sort()
    .map((path) => ({ kind: "file" as const, path }))
    .filter(
      (scope) =>
        isContextScopeContained(scope, { allowedScopes: readScopes }) &&
        scopedExecutionBoundsSchema.shape.writeScopes.element.safeParse(scope)
          .success
    );
  const { budget, maxDelegationDurationMs, workerMode, verificationCommand } =
    executionDefaults;
  return executionSystemPolicySchema.parse({
    readScopes,
    writeScopes,
    ...(writeScopes.length && { workerMode }),
    shellCommands: writeScopes.length ? [verificationCommand] : [],
    budget,
    maxDelegationDurationMs,
  });
}
