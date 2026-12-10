import { isExecutionScopeContained } from "../../policy/repository/execution/repository-execution-policy.js";
import {
  deriveAssignmentContextRequest,
  validateAssignmentContextRequest,
} from "./assignment-context-request.js";
import { resolveApprovedDecision } from "../../approval/direction-review/flow/approved-decision.js";
import { assignmentDelegationBinding } from "../../authorization/phase-b/model/assignment-execution.js";
import { validateAnalysisReferences } from "@/application/management/decision-support/synthesis/index.js";
import type { GovernanceLedger } from "../ledger/ledger.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import {
  executionAssignmentsSchema,
  type ExecutionAssignment,
} from "@/contracts/management/execution-assignment.js";
import { selectAssignmentWorkItems } from "@/contracts/management/select-assignment-work-items.js";
import { validateAssignmentProposal } from "@/contracts/management/validate-assignment-proposal.js";
import type { AssignmentPlan } from "./assignment-plan.js";
import { withGovernanceLedger } from "../ledger/governance-transaction.js";
import {
  prepareAssignmentContext,
  assignmentExecutionBudget,
  resolveAssignmentStaffing,
  resolveProposalContext,
  type Handoff,
  type Proposal,
} from "./prepare-assignment-context.js";

export class AssignmentRegistrationError extends Error {
  constructor(
    public readonly failure: "provenance" | "proposal" | "ledger",
    public readonly revisionReason?: string
  ) {
    super("Assignment Plan could not be registered.");
  }
}

function assertAssignments(
  context: ReturnType<typeof resolveProposalContext>,
  assignments: ExecutionAssignment[],
  selectedIds: readonly string[]
) {
  const workItems = selectAssignmentWorkItems(
    context.decomposition.workItems,
    selectedIds
  );
  if (!workItems) throw new Error("Invalid Assignment Plan selection.");
  const reason = validateAssignmentProposal(assignments, workItems, {
    specialistIds: context.sources.map(({ definition }) => definition.id),
    repositoryAccessCeilings: context.repositoryAccessCeilings,
  });
  if (reason) throw new Error(reason);
  for (const { rationale, contextRequest } of assignments) {
    if (contextRequest) {
      try {
        validateAssignmentContextRequest(
          contextRequest,
          context.effectiveScopes.readScopes
        );
      } catch {
        throw new AssignmentRegistrationError(
          "proposal",
          "An Assignment Context request has invalid paths or exceeds approved read scopes."
        );
      }
    }
    if (!rationale?.sources?.length) continue;
    validateAnalysisReferences(context.context, rationale.sources);
    for (const source of rationale.sources)
      if (
        "specialistId" in source &&
        context.context.decisions.filter(
          ({ specialistId }) => specialistId === source.specialistId
        ).length !== 1
      )
        throw new Error("Ambiguous Assignment source.");
  }
}

// Internal writer. The proposal is untrusted, even after it has passed the agent boundary.
export function registerAssignmentPlan(
  handoff: Handoff,
  proposal: Proposal,
  input: unknown,
  selectedIds: readonly string[],
  prepareContexts = false
): AssignmentPlan {
  let failure: AssignmentRegistrationError["failure"] = "ledger";
  try {
    return withGovernanceLedger((ledger, save) => {
      failure = "provenance";
      const context = resolveProposalContext(ledger, handoff, proposal);
      failure = "proposal";
      let assignments = executionAssignmentsSchema.parse(input);
      assertAssignments(context, assignments, selectedIds);
      if (
        prepareContexts &&
        selectedIds.length !== context.decomposition.workItems.length
      )
        throw new Error(
          "Autonomous Assignment Planning requires the whole decomposition."
        );
      if (prepareContexts)
        assignments = assignments.map((assignment) => {
          const item = context.decomposition.workItems.find(
            ({ id }) => id === assignment.workItemId
          )!;
          const contextRequest =
            assignment.contextRequest ??
            deriveAssignmentContextRequest(
              assignment,
              item,
              context.context.decisions,
              context.effectiveScopes.readScopes
            );
          if (!contextRequest)
            throw new AssignmentRegistrationError(
              "proposal",
              "An Assignment needs authorized initial Context."
            );
          return { ...assignment, contextRequest };
        });
      if (prepareContexts) {
        for (const assignment of assignments) {
          const item = context.decomposition.workItems.find(
            ({ id }) => id === assignment.workItemId
          )!;
          const predecessors = assignments.filter(
            ({ id, workItemId }) =>
              assignment.dependsOn.includes(id) ||
              item.dependsOn.includes(workItemId)
          );
          const requested = predecessors.flatMap(
            ({ contextRequest }) => contextRequest!.readScopes
          );
          if (
            !isExecutionScopeContained(
              { readScopes: requested, writeScopes: [] },
              {
                readScopes: assignment.contextRequest!.readScopes,
                writeScopes: [],
              }
            )
          )
            throw new AssignmentRegistrationError(
              "proposal",
              "A dependent Assignment must cover its predecessors’ planned read scopes."
            );
        }
      }
      const subject = {
        decompositionBinding: context.decomposition.binding,
        staffingBinding: context.staffingBinding,
        snapshot: context.snapshot,
        selectedWorkItemIds: [...selectedIds],
        assignments,
        ...(assignments.some(
          ({ repositoryAccessCeiling }) => repositoryAccessCeiling === "write"
        ) && { writeDetailingVersion: 1 as const }),
      };
      const plan = { ...subject, id: governanceDigest(subject) };
      if (!context.entry.assignmentPlans?.some(({ id }) => id === plan.id)) {
        if (prepareContexts) {
          const required = assignments.reduce(
            (total, assignment) =>
              total + (assignment.repositoryAccessCeiling === "write" ? 2 : 1),
            0
          );
          const { remainingExecutions } = assignmentExecutionBudget(context);
          if (required > remainingExecutions)
            throw new AssignmentRegistrationError(
              "proposal",
              `The Plan requires ${required} executions and only ${remainingExecutions} remain. Read costs one and Write costs two.`
            );
        }
        failure = "ledger";
        (context.entry.assignmentPlans ??= []).push(plan);
        save();
      }
      return structuredClone(plan);
    });
  } catch (error) {
    if (error instanceof AssignmentRegistrationError) throw error;
    throw new AssignmentRegistrationError(failure);
  }
}

export function resolvePreparedAssignmentPlan(
  ledger: GovernanceLedger,
  handoff: Handoff,
  id: string
) {
  const context = prepareAssignmentContext(ledger, handoff);
  const { entry, decision } = context;
  const plan = entry.assignmentPlans?.find((record) => record.id === id);
  const decomposition = entry.executionDecompositions?.find(
    ({ binding }) => binding === plan?.decompositionBinding
  );
  if (!plan || !decomposition)
    throw new Error("Assignment Plan is unavailable.");
  if (
    decomposition.approvedDecisionId !== decision.id ||
    decomposition.approvalBinding !== governanceDigest(decision) ||
    plan.staffingBinding !== context.staffingBinding ||
    governanceDigest(plan.snapshot) !== governanceDigest(context.snapshot)
  )
    throw new Error("Assignment Plan provenance changed.");
  assertAssignments(
    { ...context, decomposition },
    plan.assignments,
    plan.selectedWorkItemIds
  );
  const specialistSources = context.sources.filter(({ definition }) =>
    plan.assignments.some(({ specialistId }) => specialistId === definition.id)
  );
  return { ...context, plan, decomposition, specialistSources };
}

export function getPreparedAssignmentPlan(handoff: Handoff, id: string) {
  return withGovernanceLedger((ledger) => {
    const context = resolvePreparedAssignmentPlan(ledger, handoff, id);
    const { plan, specialistSources, decomposition } = context;
    const executionContexts = Object.fromEntries(
      plan.assignments.flatMap((assignment) => {
        const item = decomposition.workItems.find(
          ({ id }) => id === assignment.workItemId
        )!;
        const request =
          assignment.contextRequest ??
          deriveAssignmentContextRequest(
            assignment,
            item,
            context.context.decisions,
            context.effectiveScopes.readScopes
          );
        return request ? [[assignment.id, request] as const] : [];
      })
    );
    return structuredClone({
      plan,
      specialistSources,
      workItems: decomposition.workItems,
      executionContexts,
      timeoutMs: Math.min(
        context.delegation.grant.budget.maxTimeoutMs,
        context.policy.budget.maxTimeoutMs
      ),
    });
  });
}

// Resolve authenticated history without checking current execution eligibility.
export function resolveRecordedAssignmentPlan(
  ledger: GovernanceLedger,
  handoff: Handoff,
  id: string
) {
  const approved = resolveApprovedDecision(ledger, handoff.decision.id);
  const { entry, decision, snapshot } = approved;
  const delegation = entry.executionDelegations?.find(
    (item) => item.id === handoff.executionDelegation.id
  );
  const approvalBinding = governanceDigest(decision);
  const plan = entry.assignmentPlans?.find((record) => record.id === id);
  const decomposition = entry.executionDecompositions?.find(
    ({ binding }) => binding === plan?.decompositionBinding
  );
  const { sources, staffingBinding } = resolveAssignmentStaffing(approved);
  if (
    !delegation ||
    delegation.approvedDecisionId !== decision.id ||
    delegation.approvalSource === "post-direction" ||
    approvalBinding !== governanceDigest(handoff.decision) ||
    assignmentDelegationBinding(delegation) !==
      assignmentDelegationBinding(handoff.executionDelegation) ||
    !plan ||
    !decomposition ||
    decomposition.approvedDecisionId !== decision.id ||
    decomposition.approvalBinding !== approvalBinding ||
    plan.staffingBinding !== staffingBinding ||
    governanceDigest(plan.snapshot) !== governanceDigest(snapshot) ||
    plan.assignments.some(
      ({ specialistId }) =>
        !sources.some(({ definition }) => definition.id === specialistId)
    )
  )
    throw new Error("Recorded Assignment Plan provenance changed.");
  return {
    ...approved,
    synthesisProposal: approved.review.proposal,
    delegation,
    plan,
    decomposition,
    approvalBinding,
  };
}
