import type { AssignmentExecutionRequest } from "@/application/governance/index.js";
import {
  getPreparedAssignmentPlan,
  getAssignmentExecutionResults,
} from "@/application/governance/index.js";
import type { AssignmentExecutionOutput as IndividualAssignmentOutput } from "@/application/specialist/execution/index.js";
import type { PhaseBHandoff } from "../../../../../contracts/phase-handoff.js";
import type { AssignmentPlanningOutput } from "@/application/management/allocation/execution-assignment/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import { coordinateAssignmentExecutions } from "../assignment/coordinate-assignment-executions.js";
import { createConcurrencyLimit } from "../shared/concurrency-limit.js";

import { aggregateStatus } from "../shared/execution-status.js";
export type AssignmentExecutionInput = {
  handoff: PhaseBHandoff;
  selectedWorkItemIds: readonly string[];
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
      pendingWorkItems: { workItemId: string; reason: PendingReason }[];
      pendingAssignments: {
        assignmentId: string;
        workItemId: string;
        reason: PendingReason;
      }[];
    };

export type PendingReason =
  | "context-required"
  | "execution-in-progress"
  | "assignment-failed"
  | "assignment-denied"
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

export async function coordinateWorkItemExecutions(
  {
    handoff,
    plan: proposedPlan,
    selectedWorkItemIds,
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

  const limit = createConcurrencyLimit(maxConcurrentRuns);
  const selected = selectedWorkItemIds.map((id) =>
    workItems.find((item) => item.id === id)!
  );
  const pending = new Set(selectedWorkItemIds);
  type CompletedItem = Awaited<
    ReturnType<typeof coordinateAssignmentExecutions>
  >;
  const completed = new Map<string, CompletedItem>();
  const running = new Map<
    string,
    Promise<{ workItemId: string; result: CompletedItem }>
  >();
  while (true) {
    for (const item of selected) {
      if (
        !pending.has(item.id) ||
        !item.dependsOn.every(
          (id) => completed.get(id)?.status === "execution-completed"
        )
      )
        continue;
      pending.delete(item.id);
      running.set(
        item.id,
        coordinateAssignmentExecutions({
          handoff,
          planId,
          item,
          assignments: plan.assignments.filter(
            ({ workItemId }) => workItemId === item.id
          ),
          recorded: recorded.filter(({ workItemId }) => workItemId === item.id),
          contexts,
          limit,
        }).then((result) => ({ workItemId: item.id, result }))
      );
    }
    if (!running.size) break;
    const { workItemId, result } = await Promise.race(running.values());
    completed.set(workItemId, result);
    running.delete(workItemId);
  }
  const blocked = new Set(
    [...completed]
      .filter(
        ([, result]) => result.status === "failed" || result.status === "denied"
      )
      .map(([id]) => id)
  );
  let changed = true;
  while (changed) {
    changed = false;
    for (const item of selected) {
      if (
        pending.has(item.id) &&
        !blocked.has(item.id) &&
        item.dependsOn.some((id) => blocked.has(id))
      ) {
        blocked.add(item.id);
        changed = true;
      }
    }
  }
  const pendingWorkItems: Extract<
    AssignmentExecutionOutput,
    { results: unknown }
  >["pendingWorkItems"] = [];
  const pendingAssignments: CompletedItem["pendingAssignments"] = [];
  const results: CompletedItem["results"] = [];
  const workItemExecutionStatuses = selected.map((item) => {
    const result = completed.get(item.id);
    if (result) {
      results.push(...result.results);
      pendingAssignments.push(...result.pendingAssignments);
      if (result.status !== "execution-completed")
        pendingWorkItems.push({
          workItemId: item.id,
          reason:
            result.status === "failed"
              ? "assignment-failed"
              : result.status === "denied"
                ? "assignment-denied"
                : (result.pendingAssignments[0]?.reason ??
                  "dependency-pending"),
        });
      return { workItemId: item.id, status: result.status };
    }
    const reason = blocked.has(item.id)
      ? ("dependency-failed" as const)
      : ("dependency-pending" as const);
    pendingWorkItems.push({ workItemId: item.id, reason });
    const existing = recorded.filter(
      ({ workItemId }) => workItemId === item.id
    );
    results.push(
      ...existing.filter(
        (record) => record.status !== "denied" || !record.inProgress
      )
    );
    for (const assignment of plan.assignments.filter(
      ({ workItemId }) => workItemId === item.id
    ))
      if (
        !existing.some(
          (record) =>
            record.assignmentId === assignment.id &&
            record.status !== "task-prepared" &&
            (record.status !== "denied" || !record.inProgress)
        )
      )
        pendingAssignments.push({
          assignmentId: assignment.id,
          workItemId: item.id,
          reason,
        });
    return { workItemId: item.id, status: "pending" as const };
  });
  return {
    status: aggregateStatus(
      workItemExecutionStatuses,
      workItemExecutionStatuses.every(
        ({ status }) => status === "execution-completed"
      )
    ),
    planId,
    results,
    workItemExecutionStatuses,
    pendingAssignments,
    pendingWorkItems,
  };
}
