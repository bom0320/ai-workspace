import type { RefinementBasis } from "../../../records/analysis/data-flow/input.js";
import {
  resolveGovernanceRepository,
  withGovernanceLedger,
} from "../../../records/ledger/governance-transaction.js";

import { staffingProposalSchema } from "@/application/management/allocation/analysis-assignment/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import { assertRepositoryMatchesSnapshot } from "@/services/repository-snapshot/index.js";

import { deniedStaffingApproval } from "../result.js";
import { type StaffingApprovalResult } from "../data-flow/output.js";

import {
  assertProposalNotIssued,
  assertIssuanceIdsUnused,
} from "./validate-staffing-issuance.js";
import { evaluateStaffingApproval } from "./evaluate-staffing-approval.js";
import { issueStaffingScope } from "./issue-staffing-scope.js";
import { requireCurrentSystemPolicy } from "../../../policy/repository/staffing/repository-staffing-policy.js";
import {
  assertRefinementAvailable,
  verifyAnalysisSources,
} from "../../../records/analysis/analysis-provenance.js";
import { projectRefinementRequests } from "../../../records/analysis/refinement-records.js";
import { analysisRefinementSchema } from "../../../records/analysis/analysis-refinement.js";

export function approveStaffingProposal(
  input: unknown
): StaffingApprovalResult {
  return approveProposal(input);
}

export function approveRefinementProposal(
  input: unknown,
  basis: RefinementBasis
): StaffingApprovalResult {
  return approveProposal(input, basis);
}

function approveProposal(
  input: unknown,
  refinement?: RefinementBasis
): StaffingApprovalResult {
  try {
    const proposal = staffingProposalSchema.parse(input);
    if (Boolean(proposal.refinement) !== Boolean(refinement))
      return deniedStaffingApproval();
    const root = resolveGovernanceRepository(proposal.snapshot.repositoryRoot);

    return withGovernanceLedger((ledger, save) => {
      const entry = ledger.repositories[governanceDigest(root)];

      if (!entry) {
        return deniedStaffingApproval();
      }

      assertProposalNotIssued(entry, proposal.id);
      const linkage = proposal.refinement;
      if (linkage && refinement) {
        const initial = assertRefinementAvailable(
          entry,
          linkage.rootScopeId,
          linkage.changeDigest,
          proposal.assignments.length
        );
        if (
          governanceDigest(initial.scope.goal) !==
            governanceDigest(proposal.goal) ||
          governanceDigest(initial.scope.snapshot) !==
            governanceDigest(proposal.snapshot) ||
          proposal.budget.maxAgentInvocations !== proposal.assignments.length ||
          proposal.budget.maxTotalAnalysisInvocations !== undefined ||
          linkage.basisDigest !== governanceDigest(refinement.context) ||
          linkage.assessmentDigest !== governanceDigest(refinement.assessment)
        )
          return deniedStaffingApproval();
        verifyAnalysisSources(
          entry,
          linkage.rootScopeId,
          refinement.context,
          refinement.invocationIds,
          true
        );
      }

      const coverage = evaluateStaffingApproval(proposal, entry, Date.now());
      if (coverage !== "covered") {
        return coverage === "delegation-missing"
          ? { status: "denied", reason: "Missing Human Delegation." }
          : {
              status: "delegation-scope-exceeded",
              reason: "The Proposal exceeds the current Human Delegation.",
            };
      }

      const system = entry.systems.at(-1)!;
      const delegation = entry.delegations.at(-1)!;
      if (evaluateStaffingApproval(proposal, entry, Date.now()) !== "covered")
        return deniedStaffingApproval();
      const issuance = issueStaffingScope(
        proposal,
        system.version,
        {
          type: "human-delegation",
          delegationPolicyId: delegation.id,
          delegationPolicyVersion: delegation.version,
          delegationApprovalId: delegation.approval.id,
        },
        requireCurrentSystemPolicy(system.configuration).analysis
      );

      assertRepositoryMatchesSnapshot(proposal.snapshot);
      if (evaluateStaffingApproval(proposal, entry, Date.now()) !== "covered")
        return deniedStaffingApproval();

      assertIssuanceIdsUnused(ledger, issuance);

      entry.issuances.push(issuance);
      if (linkage) {
        const { scope } = issuance;
        (entry.analysisRefinements ??= []).push(
          analysisRefinementSchema.parse({
            ...linkage,
            requests: projectRefinementRequests(scope),
          })
        );
      }
      save();

      return {
        status: "approved",
        approval: issuance.approval,
        scope: issuance.scope,
      };
    });
  } catch {
    return deniedStaffingApproval();
  }
}
