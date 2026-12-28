import { readCurrentStaffingDelegation } from "../../approval/staffing/delegation/validate-delegation-configuration.js";
import type { RepositoryGovernance } from "../../records/ledger/ledger.js";
import { executionPolicyRuleViolation } from "../repository/execution/validate-execution-policy.js";
import { requireCurrentSystemRecord } from "../repository/staffing/validate-staffing-policy.js";

// Read authenticated records inside the caller's transaction. Invalid records
// fail closed. An expired current delegation may only be renewed on its existing terms.
export function resolveExistingPolicies(
  entry: RepositoryGovernance | undefined,
  root: string,
  now: number
) {
  const system = entry?.systems.at(-1);
  const staffing = system && requireCurrentSystemRecord(system, root, now);
  const previousDelegation = entry?.delegations.at(-1);
  const expiry = previousDelegation && Date.parse(previousDelegation.expiresAt);
  const renewal =
    entry &&
    previousDelegation &&
    "delegatedContextScopes" in previousDelegation &&
    expiry !== undefined &&
    expiry <= now
      ? readCurrentStaffingDelegation(entry, expiry - 1)
      : undefined;
  const active =
    !renewal && entry ? readCurrentStaffingDelegation(entry, now) : undefined;
  const currentExecution = entry?.executionPolicies?.at(-1);
  if (currentExecution && !currentExecution.policy)
    throw new Error(
      "Execution policy was revoked. Use Governance administration to replace it."
    );
  const violation =
    currentExecution?.policy &&
    executionPolicyRuleViolation(currentExecution.policy);
  if (violation) throw new Error(violation);
  return { system, staffing, active, renewal, currentExecution };
}
