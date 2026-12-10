import { readCurrentStaffingDelegation } from "../../approval/staffing/delegation/validate-delegation-configuration.js";
import type { RepositoryGovernance } from "../../records/ledger/ledger.js";
import { executionPolicyRuleViolation } from "../repository/execution/validate-execution-policy.js";
import { requireCurrentSystemRecord } from "../repository/staffing/validate-staffing-policy.js";

// Read authenticated records inside the caller's transaction. Invalid records
// fail closed; only absent records are eligible for initial configuration.
export function resolveExistingPolicies(
  entry: RepositoryGovernance | undefined,
  root: string,
  now: number
) {
  const system = entry?.systems.at(-1);
  const staffing = system && requireCurrentSystemRecord(system, root, now);
  const active = entry && readCurrentStaffingDelegation(entry, now);
  const currentExecution = entry?.executionPolicies?.at(-1);
  if (currentExecution && !currentExecution.policy)
    throw new Error(
      "Execution policy was revoked. Use Governance administration to replace it."
    );
  const violation =
    currentExecution?.policy &&
    executionPolicyRuleViolation(currentExecution.policy);
  if (violation) throw new Error(violation);
  return { system, staffing, active, currentExecution };
}
