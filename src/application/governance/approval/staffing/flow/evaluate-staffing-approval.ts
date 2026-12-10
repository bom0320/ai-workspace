import { requireCurrentSystemRecord } from "../../../policy/repository/staffing/validate-staffing-policy.js";
import type { InspectedFile } from "@/contracts/repository/inspected-file.js";
import { readCurrentStaffingDelegation } from "../delegation/validate-delegation-configuration.js";
import { realpathSync } from "node:fs";
import {
  validateStaffingProposal,
  coversStaffingDelegation,
  type StaffingProposal,
} from "@/application/management/allocation/analysis-assignment/index.js";
import type { RepositoryGovernance } from "../../../records/ledger/ledger.js";

// Current proposal validity is shared by new approval and stored issuance checks.
// It does not select an approval source or authenticate proposal issuance.
export function validateCurrentStaffingPolicy(
  proposal: StaffingProposal,
  repository: RepositoryGovernance
): InspectedFile[] {
  const system = repository.systems.at(-1);
  if (!system) throw new Error("Missing System Policy.");
  const configuration = requireCurrentSystemRecord(
    system,
    realpathSync(proposal.snapshot.repositoryRoot)
  );
  return validateStaffingProposal(proposal, configuration);
}

// A new approval must also evaluate the current delegation lifecycle.
export function evaluateStaffingApproval(
  proposal: StaffingProposal,
  repository: RepositoryGovernance,
  now: number
): "covered" | "delegation-scope-exceeded" | "delegation-missing" {
  validateCurrentStaffingPolicy(proposal, repository);
  return evaluateDelegationCoverage(proposal, repository, now);
}

// Internal policy evaluation after current Proposal validation. Both new and
// stored approval reuse this rule; file validation remains a separate concern.
export function evaluateDelegationCoverage(
  proposal: StaffingProposal,
  repository: RepositoryGovernance,
  now: number
): "covered" | "delegation-scope-exceeded" | "delegation-missing" {
  const input = readCurrentStaffingDelegation(repository, now);
  if (!input) return "delegation-missing";
  return coversStaffingDelegation(proposal, input, !!proposal.refinement)
    ? "covered"
    : "delegation-scope-exceeded";
}
