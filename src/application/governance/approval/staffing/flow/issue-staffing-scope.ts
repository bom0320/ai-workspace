import { randomUUID } from "node:crypto";
import type { StaffingProposal } from "@/application/management/allocation/analysis-assignment/index.js";
import type { StaffingSystemPolicy } from "@/contracts/governance/staffing-system-policy.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import {
  approvalRecordSchema,
  type ApprovalRecord,
} from "../approval-record.js";
import { approvedOperatingScopeSchema } from "../../../authorization/phase-a/model/authority.js";

export function issueStaffingScope(
  proposal: StaffingProposal,
  systemVersion: number,
  source: Extract<ApprovalRecord["source"], { type: "human-delegation" }>,
  analysis?: StaffingSystemPolicy["analysis"]
) {
  const approval = approvalRecordSchema.parse({
    id: `approval-${randomUUID()}`,
    proposalId: proposal.id,
    proposalDigest: governanceDigest(proposal),
    approvedAt: new Date().toISOString(),
    systemPolicyVersion: systemVersion,
    source,
  });
  const scope = approvedOperatingScopeSchema.parse({
    id: `scope-${randomUUID()}`,
    version: 1,
    proposalId: proposal.id,
    approvalRecordId: approval.id,
    policyVersion: `system:${systemVersion}`,
    goal: proposal.goal,
    snapshot: proposal.snapshot,
    assignments: proposal.assignments.map(
      ({ assignmentId, specialistId, objective, contextPaths }) => ({
        assignmentId,
        specialistId,
        objective,
        contextPaths,
      })
    ),
    budget: proposal.budget,
    ...(!proposal.refinement &&
      analysis && {
        analysis: { maxRefinementRounds: analysis.maxRefinementRounds },
      }),
  });
  return { proposal, approval, scope };
}
