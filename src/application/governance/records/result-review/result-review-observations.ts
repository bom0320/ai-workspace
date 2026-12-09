import type {
  ResultReviewContext,
  ResultReviewInput,
} from "@/application/management/evaluation/result-review/index.js";
import type { resolveRecordedAssignmentPlan } from "../assignment-plans/assignment-plan-records.js";

type HistoricalPlan = ReturnType<typeof resolveRecordedAssignmentPlan>;
type Observation = NonNullable<ResultReviewContext["observations"]>[number];

// Only known coordination reasons are safe to forward verbatim. Errors from
// Git, Worker and Planner may contain arbitrary repository or host material.
const shareableReasons = new Set([
  "context-required",
  "execution-in-progress",
  "assignment-failed",
  "assignment-denied",
  "dependency-pending",
  "dependency-failed",
  "dependency-scope",
  "dependency-artifact",
  "dependency-authority",
]);

export function resultReviewObservations(
  input: Pick<
    ResultReviewInput,
    | "executionStatuses"
    | "pendingAssignments"
    | "pendingWorkItems"
    | "workItemResults"
    | "finalResult"
  >,
  { plan, entry, delegation }: HistoricalPlan,
  evidence: ResultReviewContext["evidence"],
  canShare: (paths: readonly string[]) => boolean
): Observation[] {
  const observations: Observation[] = [];
  const knownItems = new Set(plan.selectedWorkItemIds);
  const integrations = (entry.workItemIntegrations ?? []).filter(
    ({ delegationId, result }) =>
      delegationId === delegation.id && result.planId === plan.id
  );
  const sourcePaths = ({
    assignmentId,
    workItemId,
    digest,
  }: NonNullable<Observation["conflict"]>["source"]) => {
    if (assignmentId) {
      if (
        !plan.assignments.some(
          (item) => item.id === assignmentId && item.workItemId === workItemId
        )
      )
        return;
      const executed = entry.assignmentExecutions?.find(
        (record) =>
          record.delegationId === delegation.id &&
          record.request.planId === plan.id &&
          record.request.assignmentId === assignmentId &&
          record.result?.digest === digest
      );
      return executed && "writePaths" in executed.execution
        ? executed.execution.writePaths
        : undefined;
    }
    const stored = integrations.find(
      (item) => item.result.workItemId === workItemId && item.digest === digest
    );
    return stored?.result.status === "write-integrated"
      ? stored.result.changedPaths
      : undefined;
  };
  const conflictDetails = (
    conflict:
      | NonNullable<
          Extract<
            NonNullable<ResultReviewInput["finalResult"]>,
            { status: "failed" }
          >["conflict"]
        >
      | undefined
  ) => {
    if (!conflict) return undefined;
    const allowed = sourcePaths(conflict.source);
    if (!allowed) return undefined;
    const paths = conflict.expectedPaths.filter(
      (path) => allowed.includes(path) && canShare([path])
    );
    return {
      source: conflict.source,
      paths,
      earlierChanges: conflict.earlierChanges
        .filter(({ path }) => paths.includes(path))
        .flatMap(({ path, sources }) => {
          const verified = sources.filter((source) =>
            sourcePaths(source)?.includes(path)
          );
          return verified.length ? [{ path, sources: verified }] : [];
        }),
    };
  };

  for (const assignment of plan.assignments) {
    const { id: assignmentId, workItemId } = assignment;
    const source = evidence.find(
      (item) => item.assignmentId === assignmentId && item.kind === "execution"
    );
    const recorded = source?.content as
      { status: string; failure?: string } | undefined;
    const report = input.executionStatuses?.find(
      (item) => item.assignmentId === assignmentId
    );
    const pending = input.pendingAssignments?.find(
      (item) =>
        item.assignmentId === assignmentId && item.workItemId === workItemId
    );
    if (source?.digest && recorded) {
      const disagrees =
        (report &&
          (recorded.status !== report.status ||
            (report.failure !== undefined &&
              recorded.failure !== report.failure))) ||
        (pending && recorded.status.endsWith("-completed"));
      observations.push({
        origin: "ledger",
        assignmentId,
        workItemId,
        status: recorded.status,
        failure: recorded.failure,
        sourceId: source.id,
        ...(disagrees && {
          discrepancies: [
            "Workflow status or failure differs from the execution record.",
          ],
        }),
      });
      if (
        recorded.status.endsWith("-completed") ||
        (recorded.status === "failed" && (recorded.failure || !report?.failure))
      )
        continue;
    }
    if (report || pending)
      observations.push({
        origin: "workflow",
        assignmentId,
        workItemId,
        status: report?.status ?? "pending",
        failure: report?.failure,
        reason:
          pending?.reason ??
          (report?.reason && shareableReasons.has(report.reason)
            ? report.reason
            : undefined),
      });
  }
  for (const pending of input.pendingWorkItems ?? [])
    if (knownItems.has(pending.workItemId))
      observations.push({ origin: "workflow", ...pending, status: "pending" });

  for (const result of input.workItemResults ?? []) {
    if (result.planId !== plan.id || !knownItems.has(result.workItemId))
      continue;
    const stored = integrations.find(
      ({ result: item }) => item.workItemId === result.workItemId
    );
    if (stored) {
      if (stored.result.status !== result.status)
        observations.push({
          origin: "ledger",
          workItemId: result.workItemId,
          status: stored.result.status,
          discrepancies: [
            "Workflow Work Item integration status differs from the record.",
          ],
        });
    } else if (result.status === "failed" || result.status === "pending") {
      observations.push({
        origin: "workflow",
        workItemId: result.workItemId,
        status: result.status,
        failure: result.failure,
        conflict: conflictDetails(result.conflict),
      });
    }
  }
  const final = input.finalResult;
  const storedFinal = evidence.find(
    (item) =>
      item.level === "final" && item.kind === "integration" && item.digest
  );
  if (
    storedFinal &&
    (final?.status === "pending" || final?.status === "failed")
  ) {
    const { status } = storedFinal.content as { status: string };
    observations.push({
      origin: "ledger",
      level: "final",
      status,
      sourceId: storedFinal.id,
      discrepancies: [
        "Workflow final integration status differs from the record.",
      ],
    });
  } else if (final?.status === "pending") {
    observations.push({
      origin: "workflow",
      level: "final",
      status: final.status,
      missingWorkItemIds: [
        ...new Set(final.missingWorkItemIds.filter((id) => knownItems.has(id))),
      ],
    });
  } else if (final?.status === "failed") {
    observations.push({
      origin: "workflow",
      level: "final",
      status: final.status,
      failure: final.failure,
      missingWorkItemIds: plan.selectedWorkItemIds.filter(
        (id) => !integrations.some(({ result }) => result.workItemId === id)
      ),
      conflict: conflictDetails(final.conflict),
    });
  }
  return observations;
}
