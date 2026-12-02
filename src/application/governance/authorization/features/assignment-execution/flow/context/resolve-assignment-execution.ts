import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fingerprintExecutionArtifacts } from "@/services/artifacts/index.js";
import type { WritePredecessorResult } from "@/application/specialist/analysis/index.js";
import {
  deriveAssignmentBase,
  readWriteArtifact,
} from "./derive-assignment-base.js";
import type { AssignmentWriteRecord } from "../../../../../model/assignment-execution.js";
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

export function resolveReadPredecessors(
  context: ReturnType<typeof resolveAssignmentExecution>
) {
  const { workItem, assignment, request } = context;
  if (!workItem.dependsOn.length && !assignment.dependsOn.length)
    return {
      predecessorResults: [],
      workItemPredecessorResults: [],
      writePredecessorResults: [],
      writes: [],
    };
  return collectPredecessors(
    context,
    workItem.dependsOn,
    assignment.dependsOn,
    request
  );
}

function collectPredecessors(
  context: PlanContext,
  itemIds: readonly string[],
  assignmentIds: readonly string[],
  request?: AssignmentExecutionRequest
) {
  const writes = new Map<string, AssignmentWriteRecord>();
  const writePredecessorResults: WritePredecessorResult[] = [];

  const { plan, entry, delegation, decomposition } = context;
  const records = (entry.assignmentExecutions ?? []).filter(
    (record) =>
      record.request.planId === plan.id && record.delegationId === delegation.id
  );
  const reads = records.filter(isAssignmentReadRecord);
  const dependentRead =
    request?.access === "read"
      ? request
      : reads.find(
          (record) => record.request.assignmentId === request?.assignmentId
        )?.request;
  const canShare = (scopes: (typeof reads)[number]["request"]["readScopes"]) =>
    !request ||
    (!!dependentRead &&
      isExecutionScopeContained(
        { readScopes: scopes, writeScopes: [] },
        { readScopes: dependentRead.readScopes, writeScopes: [] }
      ));
  const readResults = new Map<
    string,
    {
      assignmentId: string;
      invocationId: string;
      resultDigest: string;
      decision: NonNullable<
        Extract<
          NonNullable<(typeof reads)[number]["result"]>,
          { decision: unknown }
        >
      >["decision"];
      repositoryCommitSha: string;
    }
  >();
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    const definition = plan.assignments.find(
      (candidate) => candidate.id === id
    );
    const read = reads.find(({ request }) => request.assignmentId === id);
    if (
      !definition ||
      !read?.claimedAt ||
      read.failure ||
      !read.result ||
      governanceDigest(read.execution.snapshot) !==
        governanceDigest(plan.snapshot)
    )
      throw new AssignmentExecutionError("dependency");
    if (!canShare(read.request.readScopes))
      throw new AssignmentExecutionError("dependency-scope");
    definition.dependsOn.forEach(visit);
    if (
      definition.repositoryAccessCeiling === "read" &&
      "decision" in read.result
    ) {
      readResults.set(id, {
        assignmentId: id,
        invocationId: read.id,
        decision: read.result.decision,
        resultDigest: read.result.digest,
        repositoryCommitSha:
          read.execution.executionBase?.commitSha ?? plan.snapshot.commitSha,
      });
      return;
    }
    const write = records.find(
      (record): record is AssignmentWriteRecord =>
        !isAssignmentReadRecord(record) && record.request.assignmentId === id
    );
    if (
      !write?.claimedAt ||
      write.failure ||
      !write.result?.passed ||
      !write.result.artifacts?.patchDigest ||
      !("task" in read.result) ||
      write.execution.preparedInvocationId !== read.id
    )
      throw new AssignmentExecutionError("dependency");
    if (
      !canShare(
        write.execution.writePaths.map((path) => ({ kind: "file", path }))
      )
    )
      throw new AssignmentExecutionError("dependency-scope");
    writes.set(id, write);
    if (request) {
      try {
        const { report } = readWriteArtifact(write);
        // Worker stdout can contain material outside its declared read scope.
        // Share validated, structured execution facts and the scoped Planner contract.
        writePredecessorResults.push({
          assignmentId: id,
          workItemId: definition.workItemId,
          invocationId: write.id,
          resultDigest: write.result.digest,
          taskContractBinding: write.request.taskContractBinding,
          baseCommitSha:
            write.execution.executionBase?.commitSha ?? plan.snapshot.commitSha,
          sources: write.execution.executionBase?.sources ?? [],
          patchDigest: write.result.artifacts.patchDigest,
          task: read.result.task,
          evidence: {
            changedPaths: write.execution.writePaths.filter(
              (path) =>
                Array.isArray(report.evidence?.changedPaths) &&
                report.evidence.changedPaths.includes(path)
            ),
            approvedVerification: write.execution.verification,
            verificationPassed: report.evidence?.verification?.passed === true,
          },
          workerOutput: "withheld-unscoped" as const,
        });
      } catch {
        throw new AssignmentExecutionError("dependency-artifact");
      }
    }
  };
  const visitedWorkItems = new Set<string>();
  const visitWorkItem = (id: string): void => {
    if (visitedWorkItems.has(id)) return;
    visitedWorkItems.add(id);
    const record = entry.workItemIntegrations?.find(
      ({ delegationId, result }) =>
        delegationId === delegation.id &&
        result.planId === plan.id &&
        result.workItemId === id
    );
    const item = decomposition.workItems.find(
      (candidate) => candidate.id === id
    );
    if (!record || !item) throw new AssignmentExecutionError("dependency");
    if (record.result.status === "write-integrated") {
      try {
        const path = join(record.result.artifacts.directory, "base-commit.txt");
        const expected =
          record.result.executionBase?.commitSha ??
          record.result.snapshot.commitSha;
        if (
          !lstatSync(path).isFile() ||
          readFileSync(path, "utf8") !== `${expected}\n`
        )
          throw new Error("Work Item artifact base changed.");
        if (
          governanceDigest(
            fingerprintExecutionArtifacts(record.result.artifacts.directory)
          ) !== governanceDigest(record.result.artifacts)
        )
          throw new Error("Work Item artifacts changed.");
      } catch {
        throw new AssignmentExecutionError("dependency-artifact");
      }
    }
    item.dependsOn.forEach(visitWorkItem);
    record.result.assignmentResults.forEach(({ assignmentId }) =>
      visit(assignmentId)
    );
  };
  itemIds.forEach(visitWorkItem);
  assignmentIds.forEach(visit);
  const predecessorResults = assignmentIds.flatMap((id) => {
    const result = readResults.get(id);
    return result ? [result] : [];
  });
  const workItemPredecessorResults = itemIds.map((id) => {
    const record = entry.workItemIntegrations!.find(
      ({ delegationId, result }) =>
        delegationId === delegation.id &&
        result.planId === plan.id &&
        result.workItemId === id
    )!;
    return {
      workItemId: id,
      digest: record.digest,
      results: record.result.assignmentResults.flatMap(({ assignmentId }) => {
        const result = readResults.get(assignmentId);
        return result ? [result] : [];
      }),
    };
  });
  return {
    predecessorResults,
    workItemPredecessorResults,
    writePredecessorResults,
    writes: [...writes.values()],
  };
}

export function deriveGovernedExecutionBase(
  context: PlanContext,
  writes: readonly AssignmentWriteRecord[],
  timeoutMs: number
) {
  try {
    return deriveAssignmentBase(
      context.snapshot,
      writes,
      Math.min(
        Date.now() + timeoutMs,
        Date.parse(context.delegation.grant.expiresAt)
      )
    );
  } catch (error) {
    throw new AssignmentExecutionError("dependency-base", { cause: error });
  }
}

export function getWorkItemExecutionBase(
  handoff: Handoff,
  planId: string,
  workItemId: string
) {
  return withGovernanceLedger((ledger) => {
    const context = resolvePreparedAssignmentPlan(ledger, handoff, planId);
    const item = context.decomposition.workItems.find(
      ({ id }) => id === workItemId
    );
    if (!item || !context.plan.selectedWorkItemIds.includes(workItemId))
      throw new AssignmentExecutionError("authority");
    return resolveWorkItemExecutionBase(context, item.dependsOn);
  });
}

export function resolveWorkItemExecutionBase(
  context: PlanContext,
  dependsOn: readonly string[]
) {
  const { writes } = collectPredecessors(context, dependsOn, []);
  return deriveGovernedExecutionBase(
    context,
    writes,
    Math.min(
      context.policy.budget.maxTimeoutMs,
      context.delegation.grant.budget.maxTimeoutMs
    )
  );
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
