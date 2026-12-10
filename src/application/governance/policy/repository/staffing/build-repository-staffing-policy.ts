import { defaultOrganizationSpecialists } from "@/application/management/allocation/analysis-assignment/index.js";
import { staffingSystemPolicySchema } from "@/contracts/governance/staffing-system-policy.js";
import type { PathScope } from "@/contracts/repository/context-access-policy.js";
import { organizationStaffingPolicy } from "../../organization/staffing-policy.js";
import { enforceOrganizationStaffingRules } from "./validate-staffing-policy.js";

export function buildRepositoryStaffingPolicy(
  repositoryRoot: string,
  allowedScopes: PathScope[]
) {
  return enforceOrganizationStaffingRules(
    staffingSystemPolicySchema.parse({
      repositoryRoot,
      phase: "phase-a",
      availableSpecialists: defaultOrganizationSpecialists,
      contextAccessPolicy: { allowedScopes },
      ...organizationStaffingPolicy.defaults,
    })
  );
}
