import type { RepositoryGovernance } from "../../../records/ledger/ledger.js";
import { requireCurrentSystemPolicy } from "./repository-staffing-policy.js";
import { resolveGovernanceRepository } from "../../../records/ledger/governance-transaction.js";
import { validateContextAccessPolicy } from "@/services/repository-inspection/index.js";
import {
  staffingSystemPolicySchema,
  type StaffingSystemPolicy,
} from "@/contracts/governance/staffing-system-policy.js";

import { organizationStaffingPolicy } from "../../organization/staffing-policy.js";

export function enforceOrganizationStaffingRules(
  policy: StaffingSystemPolicy
): StaffingSystemPolicy {
  const { rules } = organizationStaffingPolicy;
  for (const name of Object.keys(
    rules.limits
  ) as (keyof typeof rules.limits)[]) {
    if (policy.limits[name] > rules.limits[name])
      throw new Error(
        `Staffing Policy ${name} exceeds the Organization limit of ${rules.limits[name]}.`
      );
  }
  const values = {
    maxAgentInvocations: policy.maxAgentInvocations,
    maxTotalAnalysisInvocations:
      policy.analysis?.maxTotalAnalysisInvocations ??
      policy.maxAgentInvocations,
    maxRefinementRounds: policy.analysis?.maxRefinementRounds ?? 0,
  };
  for (const name of Object.keys(values) as (keyof typeof values)[]) {
    if (values[name] > rules[name])
      throw new Error(
        `Staffing Policy ${name} exceeds the Organization limit of ${rules[name]}.`
      );
  }
  return policy;
}

export function validateSystemConfiguration(
  input: unknown
): StaffingSystemPolicy {
  const configuration = staffingSystemPolicySchema.parse(input);
  configuration.repositoryRoot = resolveGovernanceRepository(
    configuration.repositoryRoot
  );
  validateContextAccessPolicy(configuration.contextAccessPolicy);
  return enforceOrganizationStaffingRules(configuration);
}

// Shared current-record checks for policy queries and Proposal/Scope validation.
export function requireCurrentSystemRecord(
  system: RepositoryGovernance["systems"][number],
  repositoryRoot: string,
  now = Date.now()
): StaffingSystemPolicy {
  if (
    system.configuration.repositoryRoot !== repositoryRoot ||
    system.approval.uid !== process.getuid?.() ||
    Date.parse(system.approval.confirmedAt) > now
  )
    throw new Error("Invalid System Policy approval or Repository binding.");
  return enforceOrganizationStaffingRules(
    requireCurrentSystemPolicy(system.configuration)
  );
}
