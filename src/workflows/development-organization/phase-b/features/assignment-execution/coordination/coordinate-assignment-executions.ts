import type { AssignmentIntegrationOutput } from "@/application/integration/assignment/index.js";
import type { AssignmentExecutionRequest } from "@/application/governance/index.js";
import {
  executeAssignment,
  type AssignmentExecutionOutput as IndividualAssignmentOutput,
} from "@/application/specialist/execution/index.js";
import {
  getPreparedAssignmentPlan,
  getAssignmentExecutionResults,
  hasShareableAssignmentPredecessors,
  AssignmentExecutionError,
} from "@/application/governance/index.js";
import type { PhaseBHandoff } from "../../../../contracts/phase-handoff.js";
import type { AssignmentPlanningOutput } from "@/application/management/allocation/execution-assignment/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";

export type AssignmentExecutionInput = {
  handoff: PhaseBHandoff;
  selectedWorkItemIds: readonly string[];
  previous?: AssignmentExecutionOutput;
  workItemResults?: AssignmentIntegrationOutput[];
  plan: Extract<AssignmentPlanningOutput, { status: "prepared" }>["plan"];
};

export type AssignmentExecutionStatus =
  "execution-completed" | "pending" | "denied" | "failed";

export type AssignmentExecutionOutput =
  | { status: "denied"; failure: "plan"; planId: string }
  | {
      status: AssignmentExecutionStatus;
      planId: string;
      results: (IndividualAssignmentOutput & {
        assignmentId: string;
        workItemId: string;
      })[];
      workItemExecutionStatuses: {
        workItemId: string;
        status: AssignmentExecutionStatus;
      }[];
      pendingAssignments: {
        assignmentId: string;
        workItemId: string;
        reason: PendingReason;
      }[];
    };

type PendingReason =
  | "context-required"
  | "dependency-pending"
  | "dependency-failed"
  | "dependency-scope"
  | "dependency-artifact"
  | "dependency-authority";

export type AssignmentExecutionOptions = {
  maxConcurrentRuns?: number;
  contexts: Record<
    string,
    Pick<
      Extract<AssignmentExecutionRequest, { access: "read" }>,
      "readScopes" | "timeoutMs" | "initialReadPaths"
    > & { writeTimeoutMs?: number }
  >;
};

export async function coordinateAssignmentExecutions(
  {
    handoff,
    plan: proposedPlan,
    selectedWorkItemIds,
    previous,
    workItemResults,
  }: AssignmentExecutionInput,
  { contexts, maxConcurrentRuns = 1 }: AssignmentExecutionOptions
): Promise<AssignmentExecutionOutput> {
  if (!Number.isSafeInteger(maxConcurrentRuns) || maxConcurrentRuns < 1)
    throw new RangeError("maxConcurrentRuns must be a positive safe integer.");
  const planId = proposedPlan.id;
  let plan: ReturnType<typeof getPreparedAssignmentPlan>["plan"];
  let workItems: ReturnType<typeof getPreparedAssignmentPlan>["workItems"];
  let recorded: ReturnType<typeof getAssignmentExecutionResults>;
  try {
    ({ plan, workItems } = getPreparedAssignmentPlan(handoff, planId));
    const selected = new Set(selectedWorkItemIds);
    if (
      governanceDigest(plan) !== governanceDigest(proposedPlan) ||
      !selected.size ||
      selected.size !== selectedWorkItemIds.length ||
      selectedWorkItemIds.some(
        (id) => !workItems.some((item) => item.id === id)
      ) ||
      plan.selectedWorkItemIds.length !== selected.size ||
      plan.selectedWorkItemIds.some((id) => !selected.has(id))
    )
      throw new Error("Assignment Plan does not match selected Work Items.");
    recorded = getAssignmentExecutionResults(handoff, planId);
  } catch {
    return { status: "denied" as const, failure: "plan" as const, planId };
  }

  const resumable = new Map(
    recorded.flatMap((result) =>
      result.status === "task-prepared" &&
      result.planFormat === "structured" &&
      Object.hasOwn(contexts, result.assignmentId)
        ? [[result.assignmentId, result] as const]
        : []
    )
  );
  const terminalResults = recorded.filter(
    ({ assignmentId }) => !resumable.has(assignmentId)
  );
  type CollectedResult = IndividualAssignmentOutput & {
    assignmentId: string;
    workItemId: string;
  };
  const results: CollectedResult[] = [...terminalResults];
  const previousResults =
    previous?.planId === planId && "results" in previous
      ? previous.results
      : [];
  for (const result of previousResults)
    if (
      (result.status === "failed" || result.status === "denied") &&
      !recorded.some(({ assignmentId }) => assignmentId === result.assignmentId)
    )
      results.push(result);
  const terminal = new Set(results.map(({ assignmentId }) => assignmentId));
  const successful = new Set(
    results.flatMap((result) =>
      result.status === "read-completed" || result.status === "write-completed"
        ? [result.assignmentId]
        : []
    )
  );
  const candidates = plan.assignments
    .filter(
      ({ workItemId, id }) =>
        selectedWorkItemIds.includes(workItemId) && !terminal.has(id)
    )
    .map((assignment) => {
      const { id: assignmentId } = assignment;
      const workItem = workItems.find(
        ({ id }) => id === assignment.workItemId
      )!;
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
      return { assignment, workItem, context, prepared, request };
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
          (assignment.dependsOn.includes(result.assignmentId) ||
            workItem.dependsOn.includes(result.workItemId))
      ) ||
      workItemResults?.some(
        (result) =>
          result.status === "failed" &&
          workItem.dependsOn.includes(result.workItemId)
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
    while (running.size < maxConcurrentRuns) {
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
        executeAssignment({
          handoff,
          ...(context?.writeTimeoutMs !== undefined && {
            writeTimeoutMs: context.writeTimeoutMs,
          }),
          request,
        }).then((result) => ({ assignmentId, workItemId, ...result }))
      );
    }
    if (!running.size) break;
    const finished = await Promise.race(running.values());
    running.delete(finished.assignmentId);
    results.push(finished);
    if (
      finished.status === "read-completed" ||
      finished.status === "write-completed"
    )
      successful.add(finished.assignmentId);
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
  const workItemExecutionStatuses = selectedWorkItemIds.map((workItemId) => {
    const required = plan.assignments.filter(
      (assignment) => assignment.workItemId === workItemId
    );
    const itemResults = results.filter(
      (result) => result.workItemId === workItemId
    );
    const completed =
      required.length > 0 &&
      required.every(({ id, repositoryAccessCeiling }) =>
        itemResults.some(
          ({ assignmentId, status }) =>
            assignmentId === id &&
            status ===
              (repositoryAccessCeiling === "write"
                ? "write-completed"
                : "read-completed")
        )
      );
    return { workItemId, status: aggregateStatus(itemResults, completed) };
  });
  return {
    status: aggregateStatus(
      workItemExecutionStatuses,
      workItemExecutionStatuses.length > 0 &&
        workItemExecutionStatuses.every(
          ({ status }) => status === "execution-completed"
        )
    ),
    planId,
    results,
    workItemExecutionStatuses,
    pendingAssignments,
  };
}

function aggregateStatus(
  results: readonly { status: string }[],
  completed: boolean
): AssignmentExecutionStatus {
  if (results.some(({ status }) => status === "failed")) return "failed";
  if (results.some(({ status }) => status === "denied")) return "denied";
  return completed ? "execution-completed" : "pending";
}
