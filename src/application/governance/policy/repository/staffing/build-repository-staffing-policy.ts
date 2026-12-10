import { defaultOrganizationSpecialists } from "@/application/management/allocation/analysis-assignment/index.js";
import { staffingSystemPolicySchema } from "@/contracts/governance/staffing-system-policy.js";
import type { PathScope } from "@/contracts/repository/context-access-policy.js";
import { staffingDefaults } from "../../organization/staffing-defaults.js";

export function buildRepositoryStaffingPolicy(
  repositoryRoot: string,
  allowedScopes: PathScope[]
) {
  return staffingSystemPolicySchema.parse({
    repositoryRoot,
    phase: "phase-a",
    availableSpecialists: defaultOrganizationSpecialists,
    contextAccessPolicy: { allowedScopes },
    ...staffingDefaults,
  });
}
