import { resolvePreparedAssignmentPlan } from "../../../../../records/assignment-plans/assignment-plan-records.js";
import {
  executionScopes,
  isExecutionScopeContained,
} from "../../../../../approval/features/system-policy/model/execution-system-policy.js";
import {
  AssignmentExecutionError,
  type AssignmentExecutionRequest,
  isAssignmentReadRecord,
} from "../../../../../model/assignment-execution.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import { withGovernanceLedger } from "../../../../../records/governance-transaction.js";
import type { GovernanceLedger } from "../../../../../model/ledger.js";
import type { Handoff } from "../../../../../records/assignment-plans/prepare-assignment-context.js";

export function resolveAssignmentExecution(
  ledger: GovernanceLedger,
  handoff: Handoff,
  request: AssignmentExecutionRequest
) {
  return resolveAssignmentBinding(
    resolvePreparedAssignmentPlan(ledger, handoff, request.planId),
    request
  );
}

type PlanContext = ReturnType<typeof resolvePreparedAssignmentPlan>;

export function resolveAssignmentBinding(
  context: PlanContext,
  request: AssignmentExecutionRequest
) {
  const { plan, delegation, policy, snapshot } = context;

  const assignment = plan.assignments.find(
    ({ id }) => id === request.assignmentId
  );
  if (
    plan.id !== request.planId ||
    !assignment ||
    (request.access === "write" &&
      assignment.repositoryAccessCeiling !== "write")
  )
    throw new AssignmentExecutionError("authority");
  const { specialistId } = assignment;
  const specialist = context.specialistSources.find(
    ({ definition }) => definition.id === specialistId
  )?.definition;
  const workItem = context.decomposition.workItems.find(
    ({ id }) => id === assignment.workItemId
  );
  if (
    !specialist ||
    !workItem ||
    !context.synthesisProposal.direction.text.trim()
  )
    throw new AssignmentExecutionError("authority");
  const requested = {
    readScopes:
      request.access === "read"
        ? request.readScopes
        : request.readPaths.map((path) => ({ kind: "file" as const, path })),
    writeScopes: [],
  };
  if (
    (request.access === "read" &&
      request.initialReadPaths &&
      !isExecutionScopeContained(
        {
          readScopes: request.initialReadPaths.map((path) => ({
            kind: "file",
            path,
          })),
          writeScopes: [],
        },
        requested
      )) ||
    !isExecutionScopeContained(requested, executionScopes(delegation.grant)) ||
    !isExecutionScopeContained(requested, executionScopes(policy)) ||
    request.timeoutMs >
      Math.min(delegation.grant.budget.maxTimeoutMs, policy.budget.maxTimeoutMs)
  )
    throw new AssignmentExecutionError("authority");

  return { ...context, assignment, workItem, specialist, request };
}

export function resolveReadPredecessors({
  workItem,
  assignment,
  request,
  plan,
  entry,
  delegation,
  decomposition,
}: ReturnType<typeof resolveAssignmentExecution>) {
  if (!assignment.dependsOn.length && !workItem.dependsOn.length)
    return { predecessorResults: [], workItemPredecessorResults: [] };

  const records = (entry.assignmentExecutions ?? [])
    .filter(
      (record) =>
        record.request.planId === plan.id &&
        record.delegationId === delegation.id
    )
    .filter(isAssignmentReadRecord);
  const dependentRead =
    request.access === "read"
      ? request
      : records.find((record) => record.request.assignmentId === assignment.id)
          ?.request;

  const share = (id: string) => {
    const definition = plan.assignments.find(
      (candidate) => candidate.id === id
    );
    const record = records.find(({ request }) => request.assignmentId === id);
    const result = record?.result;
    if (
      definition?.repositoryAccessCeiling !== "read" ||
      !record?.claimedAt ||
      record.failure ||
      !result ||
      !("decision" in result) ||
      !dependentRead ||
      !isExecutionScopeContained(
        { readScopes: record.request.readScopes, writeScopes: [] },
        { readScopes: dependentRead.readScopes, writeScopes: [] }
      ) ||
      governanceDigest(record.execution.snapshot) !==
        governanceDigest(plan.snapshot)
    )
      throw new AssignmentExecutionError("dependency");
    return {
      assignmentId: id,
      invocationId: record.id,
      decision: result.decision,
      resultDigest: result.digest,
      repositoryCommitSha: plan.snapshot.commitSha,
    };
  };
  // A shared decision may contain information inherited from its own dependencies.
  // Verify the complete ancestry against the recipient before exposing any text.
  const verified = new Map<string, ReturnType<typeof share>>();
  const visit = (id: string): ReturnType<typeof share> => {
    const found = verified.get(id);
    if (found) return found;
    const ref = share(id);
    verified.set(id, ref);
    const source = plan.assignments.find((candidate) => candidate.id === id)!;
    source.dependsOn.forEach(visit);
    return ref;
  };
  const visitedWorkItems = new Set<string>();
  const visitWorkItem = (id: string) => {
    const record = entry.workItemIntegrations?.find(
      ({ delegationId, result }) =>
        delegationId === delegation.id &&
        result.planId === plan.id &&
        result.workItemId === id
    );
    if (record?.result.status !== "read-integrated")
      throw new AssignmentExecutionError("dependency");
    if (!visitedWorkItems.has(id)) {
      visitedWorkItems.add(id);
      record.result.assignmentResults.forEach(({ assignmentId }) =>
        visit(assignmentId)
      );
      const predecessor = decomposition.workItems.find(
        (item) => item.id === id
      );
      if (!predecessor) throw new AssignmentExecutionError("dependency");
      predecessor.dependsOn.forEach(visitWorkItem);
    }
    return {
      workItemId: id,
      digest: record.digest,
      results: record.result.assignmentResults.map(({ assignmentId }) =>
        visit(assignmentId)
      ),
    };
  };
  const predecessorResults = assignment.dependsOn.map(visit);
  const workItemPredecessorResults = workItem.dependsOn.map(visitWorkItem);
  return { predecessorResults, workItemPredecessorResults };
}
export function assertAssignmentReadDependencies(
  context: ReturnType<typeof resolveAssignmentExecution>
) {
  resolveReadPredecessors(context);
}

export function hasShareableAssignmentPredecessors(
  handoff: Handoff,
  request: AssignmentExecutionRequest
) {
  return withGovernanceLedger((ledger) => {
    try {
      assertAssignmentReadDependencies(
        resolveAssignmentExecution(ledger, handoff, request)
      );
      return true;
    } catch (error) {
      if (
        error instanceof AssignmentExecutionError &&
        error.failure === "dependency"
      )
        return false;
      throw error;
    }
  });
}
