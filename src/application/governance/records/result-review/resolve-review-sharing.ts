import { governanceDigest } from "@/services/governance-records/index.js";
import type { PathScope } from "@/contracts/repository/context-access-policy.js";
import {
  isContextPathAllowed,
  isContextScopeContained,
  isInspectablePath,
} from "@/services/repository-inspection/index.js";
import type { ExecutionDelegation } from "../../approval/execution-delegation/model/execution-delegation.js";
import { currentPolicyForExecutionGrant } from "../../approval/execution-delegation/flow/validate-execution-delegation-records.js";
import { executionScopes } from "../../policy/repository/execution/repository-execution-policy.js";
import type { RepositoryGovernance } from "../ledger/ledger.js";

export function resolveReviewSharing(
  entry: RepositoryGovernance,
  delegation: ExecutionDelegation,
  requestedPaths: readonly string[] | undefined
) {
  const paths = [...new Set(requestedPaths ?? [])].sort();
  if (paths.some((path) => !isInspectablePath(path)))
    throw new Error("Review sharing requires safe exact file paths.");

  const { grant } = delegation;
  const policy = currentPolicyForExecutionGrant(
    entry,
    grant,
    Date.now()
  )?.policy;
  const sharingAuthorized = delegation.status === "active" && !!policy;
  const readScopes = policy
    ? [executionScopes(grant).readScopes, executionScopes(policy).readScopes]
    : [];
  const sharedPaths = new Set(paths);
  const shareScopeDigest = governanceDigest(
    grant.shareScopes === undefined
      ? paths
      : {
          shareScopes: grant.shareScopes,
          requestedPaths: requestedPaths ? paths : null,
        }
  );

  const canSharePath = (path: string) =>
    sharingAuthorized &&
    isInspectablePath(path) &&
    readScopes.every((allowedScopes) =>
      isContextPathAllowed(path, { allowedScopes })
    ) &&
    (grant.shareScopes === undefined
      ? sharedPaths.has(path)
      : isContextPathAllowed(path, { allowedScopes: grant.shareScopes }) &&
        (requestedPaths === undefined || sharedPaths.has(path)));
  const canShareScope = (scope: PathScope) =>
    scope.kind === "file"
      ? canSharePath(scope.path)
      : sharingAuthorized &&
        isInspectablePath(scope.path) &&
        requestedPaths === undefined &&
        grant.shareScopes !== undefined &&
        [...readScopes, grant.shareScopes].every((allowedScopes) =>
          isContextScopeContained(scope, { allowedScopes })
        );
  return {
    policy,
    sharingAuthorized,
    shareScopeDigest,
    canSharePath,
    canShareScope,
  };
}
