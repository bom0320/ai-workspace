import type { StaffingSystemPolicy } from "@/contracts/governance/staffing-system-policy.js";
import type { HumanDelegationPolicyInput } from "./human-delegation-policy.js";
import { validateDelegationConfiguration } from "./validate-delegation-configuration.js";

export const initialHumanDelegationDurationMs = 24 * 60 * 60_000;

export function buildInitialHumanDelegation(
  staffing: StaffingSystemPolicy,
  now: number
): HumanDelegationPolicyInput {
  const maxTotalAnalysisInvocations =
    staffing.analysis?.maxTotalAnalysisInvocations ??
    staffing.maxAgentInvocations;
  if (maxTotalAnalysisInvocations < staffing.maxAgentInvocations)
    throw new Error(
      "Initial Human Delegation total analysis budget cannot be below its initial invocation budget."
    );

  const delegation = {
    allowedSpecialistIds: staffing.availableSpecialists.map(({ id }) => id),
    delegatedContextScopes: staffing.contextAccessPolicy.allowedScopes,
    maxAgentInvocations: staffing.maxAgentInvocations,
    maxTotalAnalysisInvocations,
    expiresAt: new Date(now + initialHumanDelegationDurationMs).toISOString(),
  };
  validateDelegationConfiguration(delegation, staffing, now);
  return delegation;
}
