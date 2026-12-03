import type { ExecutionAssignment } from "@/contracts/management/execution-assignment.js";
import type { WorkItem } from "@/contracts/management/work-item.js";
import {
  executeAssignment,
  type AssignmentExecutionOutput as IndividualAssignmentOutput,
} from "@/application/specialist/execution/index.js";
import {
  hasShareableAssignmentPredecessors,
  AssignmentExecutionError,
  type AssignmentExecutionRequest,
  type getAssignmentExecutionResults,
} from "@/application/governance/index.js";
import type { PhaseBHandoff } from "../../../../../contracts/phase-handoff.js";
import { aggregateStatus } from "../shared/execution-status.js";
import type {
  AssignmentExecutionOptions,
  PendingReason,
} from "../work-item/coordinate-work-item-executions.js";
import type { createConcurrencyLimit } from "../shared/concurrency-limit.js";

export async function coordinateAssignmentExecutions({
  handoff,
  planId,
  item,
  assignments,
  recorded,
  contexts,
  limit,
}: {
  handoff: PhaseBHandoff;
  planId: string;
  item: WorkItem;
  assignments: ExecutionAssignment[];
  recorded: ReturnType<typeof getAssignmentExecutionResults>;
  contexts: AssignmentExecutionOptions["contexts"];
  limit: ReturnType<typeof createConcurrencyLimit>;
}) {
  const resumable = new Map(
    recorded.flatMap((result) =>
      result.status === "task-prepared" &&
      result.planFormat === "structured" &&
      Object.hasOwn(contexts, result.assignmentId)
        ? [[result.assignmentId, result] as const]
        : []
    )
  );
  const inProgress = recorded.filter(
    (result) => result.status === "denied" && result.inProgress
  );
  const terminalResults = recorded.filter(
    (result) =>
      !resumable.has(result.assignmentId) && !inProgress.includes(result)
  );
  type CollectedResult = IndividualAssignmentOutput & {
    assignmentId: string;
    workItemId: string;
  };
  const results: CollectedResult[] = [...terminalResults];
  const terminal = new Set(
    [...results, ...inProgress].map(({ assignmentId }) => assignmentId)
  );
  const succeeded = (result: CollectedResult) =>
    assignments.some(
      ({ id, repositoryAccessCeiling }) =>
        id === result.assignmentId &&
        result.status ===
          (repositoryAccessCeiling === "write"
            ? "write-completed"
            : "read-completed")
    );
  const successful = new Set(
    results.flatMap((result) =>
      succeeded(result) ? [result.assignmentId] : []
    )
  );
  const candidates = assignments
    .filter(({ id }) => !terminal.has(id))
    .map((assignment) => {
      const { id: assignmentId } = assignment;
      const context = Object.hasOwn(contexts, assignmentId)
        ? contexts[assignmentId]
        : undefined;
      const prepared = resumable.get(assignmentId);
      const request: AssignmentExecutionRequest | undefined =
        context &&
        (prepared
          ? {
              planId,
              assignmentId,
              access: "write",
              taskContractBinding: prepared.taskContractBinding,
              readPaths: [],
              timeoutMs: context.writeTimeoutMs ?? context.timeoutMs,
            }
          : {
              planId,
              assignmentId,
              access: "read",
              readScopes: context.readScopes,
              ...(context.initialReadPaths && {
                initialReadPaths: context.initialReadPaths,
              }),
              timeoutMs: context.timeoutMs,
            });
      return { assignment, workItem: item, context, prepared, request };
    });
  const running = new Map<string, Promise<CollectedResult>>();
  const attempted = new Set<string>();
  const pendingReason = ({
    assignment,
    workItem,
    request,
  }: (typeof candidates)[number]): PendingReason | undefined => {
    if (!request) return "context-required";
    const failed = (status: string) =>
      status === "failed" || status === "denied";
    if (
      results.some(
        (result) =>
          failed(result.status) &&
          assignment.dependsOn.includes(result.assignmentId)
      )
    )
      return "dependency-failed";
    if (!assignment.dependsOn.every((id) => successful.has(id)))
      return "dependency-pending";
    if (!assignment.dependsOn.length && !workItem.dependsOn.length)
      return undefined;
    try {
      return hasShareableAssignmentPredecessors(handoff, request)
        ? undefined
        : "dependency-pending";
    } catch (error) {
      if (error instanceof AssignmentExecutionError) {
        if (
          error.failure === "dependency-scope" ||
          error.failure === "dependency-artifact"
        )
          return error.failure;
        return "dependency-authority";
      }
      return "dependency-pending";
    }
  };
  while (true) {
    while (true) {
      const next = candidates.find(
        (candidate) =>
          !attempted.has(candidate.assignment.id) && !pendingReason(candidate)
      );
      if (!next?.request) break;
      const {
        assignment: { id: assignmentId, workItemId },
        context,
        request,
      } = next;
      attempted.add(assignmentId);
      running.set(
        assignmentId,
        limit(() =>
          executeAssignment({
            handoff,
            ...(context?.writeTimeoutMs !== undefined && {
              writeTimeoutMs: context.writeTimeoutMs,
            }),
            request,
          })
        ).then(
          (result) => ({ assignmentId, workItemId, ...result }),
          () => ({
            assignmentId,
            workItemId,
            status: "denied",
            failure: "authority",
          })
        )
      );
    }
    if (!running.size) break;
    const finished = await Promise.race(running.values());
    running.delete(finished.assignmentId);
    results.push(finished);
    if (succeeded(finished)) successful.add(finished.assignmentId);
  }

  const pendingAssignments = candidates.flatMap((candidate) => {
    const { assignment, workItem, prepared } = candidate;
    if (attempted.has(assignment.id)) return [];
    if (prepared) results.push(prepared);
    return [
      {
        assignmentId: assignment.id,
        workItemId: workItem.id,
        reason: pendingReason(candidate) ?? "dependency-pending",
      },
    ];
  });
  pendingAssignments.push(
    ...inProgress.map(({ assignmentId, workItemId }) => ({
      assignmentId,
      workItemId,
      reason: "execution-in-progress" as const,
    }))
  );
  return {
    results,
    pendingAssignments,
    status: aggregateStatus(
      results,
      assignments.length > 0 &&
        assignments.every(({ id }) => successful.has(id))
    ),
  };
}
