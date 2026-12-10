import type { StaffingSystemPolicyResult } from "./data-flow/output.js";
import {
  resolveGovernanceRepository,
  withGovernanceLedger,
} from "../../../records/ledger/governance-transaction.js";
import { governanceDigest } from "@/services/governance-records/index.js";

import type { StaffingAssignmentConstraints } from "@/application/management/allocation/analysis-assignment/index.js";
import type { RepositoryGovernance } from "../../../records/ledger/ledger.js";
import { readCurrentStaffingDelegation } from "../../../approval/staffing/delegation/validate-delegation-configuration.js";
import {
  validateSystemConfiguration,
  requireCurrentSystemRecord,
} from "./validate-staffing-policy.js";

// Return a detached configuration under a short authenticated read transaction.
// The caller must not keep the ledger locked while an Agent or Human responds.
export function getStaffingSystemPolicy(
  repositoryPath: string,
  requireDelegation = false
): StaffingSystemPolicyResult {
  try {
    const root = resolveGovernanceRepository(repositoryPath);
    return withGovernanceLedger((ledger) => {
      const entry = ledger.repositories[governanceDigest(root)];
      const system = entry?.systems.at(-1);
      if (!system) throw new Error("Missing System Policy.");
      const configuration = requireCurrentSystemRecord(system, root);
      const assignmentConstraints = readAssignmentConstraints(entry);
      if (requireDelegation && !assignmentConstraints)
        return {
          status: "denied",
          reason:
            "Autonomous analysis requires a current Human Delegation matching the System Policy.",
        };
      return {
        status: "ready",
        configuration: validateSystemConfiguration(configuration),
        version: system.version,
        ...(assignmentConstraints && { assignmentConstraints }),
      };
    });
  } catch {
    return {
      status: "denied",
      reason:
        "System Policy unavailable: configure a current Human-approved policy for this Repository and check trusted records. Legacy policies require explicit Human reapproval.",
    };
  }
}

function readAssignmentConstraints(
  entry: RepositoryGovernance
): StaffingAssignmentConstraints | undefined {
  try {
    const delegation = readCurrentStaffingDelegation(entry, Date.now());
    if (!delegation) return;
    const {
      allowedSpecialistIds,
      delegatedContextScopes,
      maxAgentInvocations,
      maxTotalAnalysisInvocations,
    } = delegation;
    return {
      allowedSpecialistIds,
      delegatedContextScopes,
      maxAgentInvocations,
      ...(maxTotalAnalysisInvocations !== undefined && {
        maxTotalAnalysisInvocations,
      }),
    };
  } catch {
    // The System Policy remains usable for discovery; approval rechecks delegation.
    return undefined;
  }
}
