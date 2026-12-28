import type { PathScope } from "@/contracts/repository/context-access-policy.js";
import {
  buildInitialHumanDelegation,
  initialHumanDelegationDurationMs,
} from "../../approval/staffing/delegation/build-initial-human-delegation.js";
import { validateDelegationConfiguration } from "../../approval/staffing/delegation/validate-delegation-configuration.js";
import { buildRepositoryExecutionPolicy } from "../repository/execution/build-repository-execution-policy.js";
import { scopedExecutionBoundsSchema } from "../repository/execution/repository-execution-policy.js";
import { buildRepositoryStaffingPolicy } from "../repository/staffing/build-repository-staffing-policy.js";
import type { resolveExistingPolicies } from "./resolve-existing-policies.js";

export function prepareMissingPolicies(
  existing: ReturnType<typeof resolveExistingPolicies>,
  root: string,
  trackedFiles: ReadonlySet<string>,
  explicitScopes: PathScope[] | undefined,
  now: number
) {
  const initialScopes =
    explicitScopes ??
    existing.staffing?.contextAccessPolicy.allowedScopes ??
    [
      ...new Map(
        [...trackedFiles].sort().map((file) => {
          const [path, ...descendants] = file.split("/");
          const scope: PathScope = {
            kind: descendants.length ? "directory" : "file",
            path,
          };
          return [path, scope] as const;
        })
      ).values(),
    ].filter(
      (scope) =>
        scopedExecutionBoundsSchema.shape.readScopes.element.safeParse(scope)
          .success
    );
  if (!initialScopes.length)
    throw new Error("Organization requires a nonempty initial read scope.");

  const staffing =
    existing.staffing ?? buildRepositoryStaffingPolicy(root, initialScopes);
  const renewal = existing.renewal && {
    ...existing.renewal,
    expiresAt: new Date(now + initialHumanDelegationDurationMs).toISOString(),
  };
  if (renewal) validateDelegationConfiguration(renewal, staffing, now);
  return {
    initialScopes,
    staffing,
    executionPolicy:
      existing.currentExecution?.policy ??
      buildRepositoryExecutionPolicy(initialScopes, trackedFiles),
    analysis:
      existing.active ?? renewal ?? buildInitialHumanDelegation(staffing, now),
  };
}
