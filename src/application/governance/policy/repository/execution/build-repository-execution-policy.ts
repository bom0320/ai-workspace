import type { PathScope } from "@/contracts/repository/context-access-policy.js";
import { isInspectablePath } from "@/services/repository-inspection/index.js";
import { organizationExecutionPolicy } from "../../organization/execution-policy.js";
import { validateExecutionPolicyConfiguration } from "./validate-execution-policy.js";
import { scopedExecutionBoundsSchema } from "./repository-execution-policy.js";

export function buildRepositoryExecutionPolicy(
  readScopes: PathScope[],
  trackedFiles: ReadonlySet<string>
) {
  const paths = [...trackedFiles];
  // A safe tracked descendant establishes a directory at this Snapshot.
  const writeScopes = readScopes.filter(
    (scope) =>
      isInspectablePath(scope.path) &&
      scopedExecutionBoundsSchema.shape.writeScopes.element.safeParse(scope)
        .success &&
      (scope.kind === "file"
        ? trackedFiles.has(scope.path)
        : paths.some((path) => path.startsWith(`${scope.path}/`)))
  );
  const { budget, maxDelegationDurationMs, workerMode, verificationCommand } =
    organizationExecutionPolicy.defaults;
  return validateExecutionPolicyConfiguration({
    readScopes,
    writeScopes,
    ...(writeScopes.length && { workerMode }),
    shellCommands: writeScopes.length ? [verificationCommand] : [],
    budget,
    maxDelegationDurationMs,
  });
}
