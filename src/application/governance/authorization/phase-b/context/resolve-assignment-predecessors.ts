import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fingerprintExecutionArtifacts } from "@/services/artifacts/index.js";
import type {
  AssignmentDependencyResult,
  AssignmentPredecessorResult,
  WriteAssignmentPredecessorResult,
} from "@/application/specialist/analysis/index.js";
import {
  deriveAssignmentBase,
  readWriteArtifact,
} from "./derive-assignment-base.js";
import type { AssignmentWriteRecord } from "../model/assignment-execution.js";
import { resolvePreparedAssignmentPlan } from "../../../records/assignment-plans/assignment-plan-records.js";
import { isExecutionScopeContained } from "../../../policy/repository/execution/repository-execution-policy.js";
import {
  AssignmentExecutionError,
  type AssignmentExecutionRequest,
  type AssignmentReadRecord,
  isAssignmentReadRecord,
} from "../model/assignment-execution.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import { withGovernanceLedger } from "../../../records/ledger/governance-transaction.js";
import type { Handoff } from "../../../records/assignment-plans/prepare-assignment-context.js";

import { resolveAssignmentExecution } from "./resolve-assignment-execution.js";
type PlanContext = ReturnType<typeof resolvePreparedAssignmentPlan>;
export function resolveAssignmentPredecessors(
  context: ReturnType<typeof resolveAssignmentExecution>,
  recordedExecution?: AssignmentReadRecord["execution"]
) {
  const { workItem, assignment, request } = context;
  return collectPredecessors(
    context,
    workItem.dependsOn,
    assignment.dependsOn,
    request,
    recordedExecution
  );
}

function collectPredecessors(
  context: PlanContext,
  itemIds: readonly string[],
  assignmentIds: readonly string[],
  request?: AssignmentExecutionRequest,
  recordedExecution?: AssignmentReadRecord["execution"]
) {
  if (!itemIds.length && !assignmentIds.length)
    return {
      assignmentPredecessorResults: [],
      workItemPredecessorResults: [],
      predecessorDigest: undefined,
      writePredecessorRecords: [],
    };
  // Historical recipients bind the pre-hierarchy JSON shape. The oldest Work
  // Item dependencies also bind the Integration digest.
  const historical =
    recordedExecution && !recordedExecution.predecessorResultVersion;
  const legacy =
    historical &&
    !!recordedExecution.predecessorDigest &&
    !recordedExecution.workItemPredecessorVersion &&
    itemIds.length > 0;
  const writePredecessorRecords = new Map<string, AssignmentWriteRecord>();
  const results = new Map<string, AssignmentPredecessorResult>();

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
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    const definition = plan.assignments.find(
      (candidate) => candidate.id === id
    );
    const [read, duplicateRead] = reads.filter(
      ({ request }) => request.assignmentId === id
    );
    if (
      duplicateRead ||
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
    if (definition.repositoryAccessCeiling === "read") {
      if (!("decision" in read.result))
        throw new AssignmentExecutionError("dependency");
      results.set(id, {
        status: "read-completed",
        assignmentId: id,
        invocationId: read.id,
        decision: read.result.decision,
        resultDigest: read.result.digest,
        repositoryCommitSha:
          read.execution.executionBase?.commitSha ?? plan.snapshot.commitSha,
      });
      return;
    }
    const [write, duplicateWrite] = records.filter(
      (record): record is AssignmentWriteRecord =>
        !isAssignmentReadRecord(record) && record.request.assignmentId === id
    );
    if (
      duplicateWrite ||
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
    writePredecessorRecords.set(id, write);
    if (request) {
      try {
        const { report } = readWriteArtifact(write);
        // Worker stdout can contain material outside its declared read scope.
        // Share validated, structured execution facts and the scoped Planner contract.
        results.set(id, {
          status: "write-completed",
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
    const record = legacy
      ? entry.workItemIntegrations?.find(
          ({ delegationId, result }) =>
            delegationId === delegation.id &&
            result.planId === plan.id &&
            result.workItemId === id
        )
      : undefined;
    const item = decomposition.workItems.find(
      (candidate) => candidate.id === id
    );
    const required = plan.assignments.filter(
      ({ workItemId }) => workItemId === id
    );
    if (
      !item ||
      !plan.selectedWorkItemIds.includes(id) ||
      !required.length ||
      (legacy && !record)
    )
      throw new AssignmentExecutionError("dependency");
    if (record?.result.status === "write-integrated") {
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
    required.forEach(({ id: assignmentId }) => visit(assignmentId));
  };
  itemIds.forEach(visitWorkItem);
  assignmentIds.forEach(visit);
  // Integration only needs the topologically ordered records used for replay.
  const requiredResult = (id: string) => {
    const result = results.get(id);
    if (!result) throw new AssignmentExecutionError("dependency");
    return result;
  };
  const directAssignmentResults = request
    ? assignmentIds.map(requiredResult)
    : [];
  const referencesFor = (results: readonly AssignmentPredecessorResult[]) =>
    results.map(({ assignmentId, invocationId, resultDigest }) => ({
      assignmentId,
      invocationId,
      digest: resultDigest,
    }));
  const workItemPredecessorResults = request
    ? itemIds.map((id) => {
        const assignmentResults = plan.assignments
          .filter(({ workItemId }) => workItemId === id)
          .map(({ id }) => requiredResult(id));
        return {
          workItemId: id,
          digest: governanceDigest({
            kind: "work-item-execution",
            workItemId: id,
            references: referencesFor(assignmentResults),
          }),
          assignmentResults,
        };
      })
    : [];
  const directInvocationIds = new Set(
    [
      ...directAssignmentResults,
      ...workItemPredecessorResults.flatMap(
        ({ assignmentResults }) => assignmentResults
      ),
    ].map(({ invocationId }) => invocationId)
  );
  const allWriteResults = [...results.values()].filter(
    (result): result is WriteAssignmentPredecessorResult =>
      result.status === "write-completed"
  );
  const transitiveWriteResults = allWriteResults.filter(
    ({ invocationId }) => !directInvocationIds.has(invocationId)
  );
  const assignmentPredecessorResults: AssignmentDependencyResult[] = [
    ...directAssignmentResults.map((result) => ({
      ...result,
      dependencyKind: "direct" as const,
    })),
    ...transitiveWriteResults.map((result) => ({
      ...result,
      dependencyKind: "transitive" as const,
    })),
  ];
  const collaboration = {
    assignmentPredecessorResults,
    workItemPredecessorResults,
  };
  const versionOnePayload =
    recordedExecution?.predecessorResultVersion === 1
      ? {
          assignmentPredecessorResults: directAssignmentResults,
          workItemPredecessorResults,
          ...(transitiveWriteResults.length && {
            transitiveWritePredecessorResults: transitiveWriteResults,
          }),
        }
      : undefined;
  const readProjection = (results: AssignmentPredecessorResult[]) =>
    results.flatMap(({ status, ...result }) =>
      status === "read-completed" ? [result] : []
    );
  const historicalPayload = historical
    ? {
        predecessorResults: readProjection(directAssignmentResults),
        workItemPredecessorResults: workItemPredecessorResults.map(
          ({ workItemId, assignmentResults, digest }) => ({
            workItemId,
            digest: legacy
              ? entry.workItemIntegrations!.find(
                  ({ delegationId, result }) =>
                    delegationId === delegation.id &&
                    result.planId === plan.id &&
                    result.workItemId === workItemId
                )!.digest
              : digest,
            ...(!legacy && {
              executionReferences: referencesFor(assignmentResults),
            }),
            results: readProjection(assignmentResults),
          })
        ),
        ...(allWriteResults.length && {
          writePredecessorResults: allWriteResults.map(
            ({ status, ...result }) => result
          ),
        }),
      }
    : undefined;
  return {
    ...collaboration,
    predecessorDigest:
      assignmentPredecessorResults.length ||
      workItemPredecessorResults.length ||
      allWriteResults.length
        ? governanceDigest(
            historicalPayload ?? versionOnePayload ?? collaboration
          )
        : undefined,
    writePredecessorRecords: [...writePredecessorRecords.values()],
  };
}

export function deriveGovernedExecutionBase(
  context: PlanContext,
  writePredecessorRecords: readonly AssignmentWriteRecord[],
  timeoutMs: number
) {
  try {
    return deriveAssignmentBase(
      context.snapshot,
      writePredecessorRecords,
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
  const { writePredecessorRecords } = collectPredecessors(
    context,
    dependsOn,
    []
  );
  return deriveGovernedExecutionBase(
    context,
    writePredecessorRecords,
    Math.min(
      context.policy.budget.maxTimeoutMs,
      context.delegation.grant.budget.maxTimeoutMs
    )
  );
}

export function assertAssignmentDependencies(
  context: ReturnType<typeof resolveAssignmentExecution>
) {
  resolveAssignmentPredecessors(context);
}

export function hasShareableAssignmentPredecessors(
  handoff: Handoff,
  request: AssignmentExecutionRequest
) {
  return withGovernanceLedger((ledger) => {
    try {
      assertAssignmentDependencies(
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
