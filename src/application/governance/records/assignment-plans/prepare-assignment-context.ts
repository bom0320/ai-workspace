import type { ExecutionAssignment } from "@/contracts/management/execution-assignment.js";
import { isContextScopeContained } from "@/services/repository-inspection/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import { assertRepositoryMatchesSnapshot } from "@/services/repository-snapshot/index.js";
import type { WorkDecompositionResult } from "@/application/management/work-decomposition/index.js";
import { resolveExecutionHandoff } from "../../handoff/verify-execution-handoff.js";
import { executionScopes } from "../../policy/repository/execution/repository-execution-policy.js";
import type { GovernanceLedger } from "../ledger/ledger.js";
import { withGovernanceLedger } from "../ledger/governance-transaction.js";
import { findRegisteredWorkDecomposition } from "../work-items/work-decomposition-records.js";

export type Handoff = Parameters<typeof resolveExecutionHandoff>[1];
export type Proposal = Extract<WorkDecompositionResult, { status: "proposed" }>;

function intersectScopes(
  granted: ReturnType<typeof executionScopes>["readScopes"],
  permitted: typeof granted
) {
  return [
    ...granted.filter((scope) =>
      isContextScopeContained(scope, { allowedScopes: permitted })
    ),
    ...permitted.filter((scope) =>
      isContextScopeContained(scope, { allowedScopes: granted })
    ),
  ].filter(
    (scope, index, scopes) =>
      scopes.findIndex(
        ({ kind, path }) => kind === scope.kind && path === scope.path
      ) === index
  );
}

export function resolveAssignmentStaffing({
  entry,
  analysisSources,
}: Pick<
  ReturnType<typeof resolveExecutionHandoff>,
  "entry" | "analysisSources"
>) {
  const approvedSources = analysisSources.map(({ scope, assignment }) => {
    const issuance = entry.issuances.find(
      (record) =>
        record.scope.id === scope.id && record.scope.version === scope.version
    );
    const definition = entry.systems
      .find(({ version }) => version === issuance?.approval.systemPolicyVersion)
      ?.configuration.availableSpecialists.find(
        ({ id }) => id === assignment.specialistId
      );
    if (
      !issuance ||
      !definition ||
      definition.authority.repositoryAccess !== "read" ||
      definition.authority.shellExecution
    )
      throw new Error("Approved Specialist definition is unavailable.");
    return {
      scopeId: scope.id,
      scopeVersion: scope.version,
      approvalRecordId: issuance.approval.id,
      assignmentId: assignment.assignmentId,
      assignmentObjective: assignment.objective,
      definition,
    };
  });
  // The persisted binding covers the original Phase A policy registration.
  const staffingBinding = governanceDigest(approvedSources);
  const sources = approvedSources.map(
    ({ definition: { id, role, objective }, ...source }) => ({
      ...source,
      definition: { id, role, objective },
    })
  );
  const definitions = new Map<string, string>();
  for (const { definition } of sources) {
    const digest = governanceDigest(definition);
    const prior = definitions.get(definition.id);
    if (prior && prior !== digest)
      throw new Error("Approved Specialist identity is ambiguous.");
    definitions.set(definition.id, digest);
  }
  return { sources, staffingBinding };
}

export function prepareAssignmentContext(
  ledger: GovernanceLedger,
  handoff: Handoff
) {
  const handoffContext = resolveExecutionHandoff(ledger, handoff);
  const { snapshot, delegation, policy } = handoffContext;
  if (Date.parse(delegation.grant.expiresAt) <= Date.now())
    throw new Error(
      "Assignment Plan requires an unexpired Execution Delegation."
    );
  assertRepositoryMatchesSnapshot(snapshot);

  const { sources, staffingBinding } =
    resolveAssignmentStaffing(handoffContext);
  const granted = executionScopes(delegation.grant);
  const permitted = executionScopes(policy);
  const effectiveScopes = {
    readScopes: intersectScopes(granted.readScopes, permitted.readScopes),
    writeScopes: intersectScopes(granted.writeScopes, permitted.writeScopes),
  };
  const repositoryAccessCeilings: ExecutionAssignment["repositoryAccessCeiling"][] =
    [];
  if (effectiveScopes.readScopes.length) repositoryAccessCeilings.push("read");
  if (
    effectiveScopes.writeScopes.length &&
    delegation.grant.workerMode === "codex-worktree" &&
    policy.workerMode === "codex-worktree"
  )
    repositoryAccessCeilings.push("write");
  return {
    ...handoffContext,
    sources,
    staffingBinding,
    effectiveScopes,
    repositoryAccessCeilings,
  };
}

export function resolveProposalContext(
  ledger: GovernanceLedger,
  handoff: Handoff,
  proposal: Proposal
) {
  const context = prepareAssignmentContext(ledger, handoff);
  const decomposition = findRegisteredWorkDecomposition(
    context.entry,
    proposal,
    governanceDigest(context.decision)
  );
  if (!decomposition || proposal.approvedDecisionId !== context.decision.id)
    throw new Error(
      "Assignment Plan requires the registered Work Decomposition."
    );
  return { ...context, decomposition };
}

// Only the Phase B preparation application uses this context to solicit a proposal.
export function getAssignmentPlanContext(handoff: Handoff, proposal: Proposal) {
  return withGovernanceLedger((ledger) => {
    const context = resolveProposalContext(ledger, handoff, proposal);
    const specialists = new Map(
      context.sources.map(({ definition }) => [
        definition.id,
        {
          id: definition.id,
          role: definition.role,
          objective: definition.objective,
        },
      ])
    );
    const { maxExecutions, remainingExecutions } =
      assignmentExecutionBudget(context);
    return structuredClone({
      specialists: [...specialists.values()],
      analysis: {
        goal: context.context.goal,
        approvedDecision: context.decision,
        synthesis: context.synthesisProposal,
        decisions: context.context.decisions,
        comparison: context.context.comparison,
        assignments: context.sources.map(
          ({ assignmentId, assignmentObjective, definition }) => ({
            assignmentId,
            objective: assignmentObjective,
            specialistId: definition.id,
          })
        ),
      },
      executionLimits: {
        ...context.effectiveScopes,
        shellCommands: context.delegation.grant.shellCommands.filter(
          (command) => context.policy.shellCommands.includes(command)
        ),
        maxExecutions,
        remainingExecutions,
        maxTimeoutMs: Math.min(
          context.delegation.grant.budget.maxTimeoutMs,
          context.policy.budget.maxTimeoutMs
        ),
        expiresAt: context.delegation.grant.expiresAt,
      },
      repositoryAccessCeilings: context.repositoryAccessCeilings,
    });
  });
}

export function assignmentExecutionBudget({
  entry,
  delegation,
  policy,
}: Pick<
  ReturnType<typeof prepareAssignmentContext>,
  "entry" | "delegation" | "policy"
>) {
  const maxExecutions = Math.min(
    delegation.grant.budget.maxExecutions,
    policy.budget.maxExecutions
  );
  const consumed = [
    ...(entry.executionReservations ?? []),
    ...(entry.assignmentExecutions ?? []),
  ].filter(({ delegationId }) => delegationId === delegation.id).length;
  return {
    maxExecutions,
    remainingExecutions: Math.max(0, maxExecutions - consumed),
  };
}
