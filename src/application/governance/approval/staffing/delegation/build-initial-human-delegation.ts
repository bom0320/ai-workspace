import type { StaffingSystemPolicy } from "@/contracts/governance/staffing-system-policy.js";
import type { HumanDelegationPolicyInput } from "./human-delegation-policy.js";
import { validateDelegationConfiguration } from "./validate-delegation-configuration.js";

export function buildInitialHumanDelegation(
  staffing: StaffingSystemPolicy,
  now: number
): HumanDelegationPolicyInput {
  const delegation = {
    allowedSpecialistIds: staffing.availableSpecialists.map(({ id }) => id),
    delegatedContextScopes: staffing.contextAccessPolicy.allowedScopes,
    maxAgentInvocations: Math.min(2, staffing.maxAgentInvocations),
    expiresAt: new Date(now + 24 * 60 * 60_000).toISOString(),
  };
  validateDelegationConfiguration(delegation, staffing, now);
  return delegation;
}
