import type { ResultReviewInput } from "@/application/management/evaluation/result-review/index.js";
import type { ResultReviewContext } from "@/application/management/evaluation/result-review/index.js";
import { readBoundExecutionPatch } from "@/services/artifacts/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import { isInspectablePath } from "@/services/repository-inspection/index.js";
import { readWriteArtifact } from "../../authorization/phase-b/context/derive-assignment-base.js";
import { isAssignmentReadRecord } from "../../authorization/phase-b/model/assignment-execution.js";
import { resolvePreparedAssignmentPlan } from "../assignment-plans/assignment-plan-records.js";
import { withGovernanceLedger } from "../ledger/governance-transaction.js";
import { resolveIntegratedAssignmentSources } from "../work-items/work-item-integration-records.js";

export class ResultReviewArtifactError extends Error {}
const maxPatchBytes = 64 * 1024;
const same = (left: unknown, right: unknown) =>
  governanceDigest(left ?? null) === governanceDigest(right ?? null);

export function prepareResultReviewContext(input: ResultReviewInput) {
  return withGovernanceLedger((ledger) => {
    const { handoff, planId, finalResult } = input;
    const {
      entry,
      plan,
      decomposition,
      context: approved,
      synthesisProposal,
      delegation,
    } = resolvePreparedAssignmentPlan(ledger, handoff, planId);
    const sharedPaths = new Set(input.sharePaths);
    if ([...sharedPaths].some((path) => !isInspectablePath(path)))
      throw new Error("Review sharing requires safe exact file paths.");
    const canShare = (paths: readonly string[]) =>
      paths.length > 0 && paths.every((path) => sharedPaths.has(path));

    const context: ResultReviewContext = {
      requirements: [
        { id: "goal", text: approved.goal.objective },
        ...(approved.goal.constraints ?? []).map((text, index) => ({
          id: `constraint:${index}`,
          text,
        })),
        { id: "direction", text: synthesisProposal.direction.text },
      ],
      evidence: [],
      limitations: [],
    };
    const addEvidence = (
      source: Omit<ResultReviewContext["evidence"][number], "id">
    ) =>
      context.evidence.push({
        id: `source:${context.evidence.length + 1}`,
        ...source,
      });

    const integrated = plan.selectedWorkItemIds.map((workItemId) => {
      try {
        return resolveIntegratedAssignmentSources(
          ledger,
          handoff,
          planId,
          workItemId
        );
      } catch (cause) {
        throw new ResultReviewArtifactError(
          "Stored integration evidence could not be verified.",
          { cause }
        );
      }
    });
    const records = (entry.assignmentExecutions ?? []).filter(
      ({ request, delegationId }) =>
        request.planId === planId && delegationId === delegation.id
    );
    const successfulIntegrations = integrated.flatMap((item) =>
      item ? [item] : []
    );
    for (const [index, workItemId] of plan.selectedWorkItemIds.entries()) {
      const item = decomposition.workItems.find(({ id }) => id === workItemId)!;
      context.requirements.push(
        { id: `work:${index}:objective`, workItemId, text: item.objective },
        { id: `work:${index}:deliverable`, workItemId, text: item.deliverable }
      );
      const recorded = integrated[index];
      const itemOutcome = input.workItemResults?.find(
        (value) => value.planId === planId && value.workItemId === workItemId
      );
      if (
        !recorded &&
        (itemOutcome?.status === "failed" || itemOutcome?.status === "pending")
      )
        context.limitations.push(
          `Work Item ${workItemId} integration was reported as ${itemOutcome.status}.`
        );
      addEvidence({
        kind: "integration",
        workItemId,
        digest: recorded?.digest,
        content: {
          status:
            recorded?.result.status ??
            (itemOutcome?.status === "failed" ? "failed" : "pending"),
        },
      });
      if (recorded?.result.status === "write-integrated") {
        const result = recorded.result;
        const base = result.executionBase?.commitSha ?? plan.snapshot.commitSha;
        try {
          const patch = readBoundExecutionPatch(
            result.artifacts,
            base,
            (report) => {
              if (
                report.planId !== planId ||
                report.workItemId !== workItemId ||
                report.status !== result.status ||
                !same(report.snapshot, plan.snapshot) ||
                !same(report.assignmentResults, result.assignmentResults) ||
                !same(report.executionBase, result.executionBase) ||
                !same(report.changedPaths, result.changedPaths) ||
                (report.verification as { passed?: boolean } | undefined)
                  ?.passed !== true
              )
                return undefined;
              return base;
            }
          );
          if (canShare(result.changedPaths) && patch.length <= maxPatchBytes)
            addEvidence({
              kind: "change",
              workItemId,
              digest: result.artifacts.patchDigest,
              content: {
                patch: patch.toString("utf8"),
                verificationPassed: true,
              },
            });
          else
            context.limitations.push(
              `Integrated changes for ${workItemId} exceed the review sharing scope or patch limit.`
            );
        } catch (cause) {
          throw new ResultReviewArtifactError(
            "Work Item artifact verification failed.",
            { cause }
          );
        }
      }
    }

    for (const [index, assignment] of plan.assignments.entries()) {
      const {
        id: assignmentId,
        workItemId,
        objective,
        deliverable,
      } = assignment;
      const scope = { assignmentId, workItemId };
      context.requirements.push(
        { ...scope, id: `assignment:${index}:objective`, text: objective },
        { ...scope, id: `assignment:${index}:deliverable`, text: deliverable }
      );
      const stored = integrated
        .find((item) => item?.result.workItemId === workItemId)
        ?.assignments.find(
          ({ execution }) => execution.request.assignmentId === assignmentId
        );
      const matching = records.filter(
        ({ request }) => request.assignmentId === assignmentId
      );
      const execution =
        stored?.execution ??
        matching.find((record) => !isAssignmentReadRecord(record)) ??
        matching[0];
      const prepared =
        stored?.prepared ?? matching.find(isAssignmentReadRecord);
      const source = {
        ...scope,
        invocationId: execution?.id,
        digest: execution?.failure?.digest ?? execution?.result?.digest,
      };
      const read =
        prepared && isAssignmentReadRecord(prepared) ? prepared : undefined;
      // A free-text analysis or plan can reveal any file within its supplied read scope.
      const shareRead =
        !!read &&
        read.request.readScopes.every(
          ({ kind, path }) => kind === "file" && sharedPaths.has(path)
        );
      const decision =
        read?.result && "decision" in read.result
          ? read.result.decision
          : undefined;
      const task =
        read?.result && "task" in read.result ? read.result.task : undefined;
      const write =
        execution && !isAssignmentReadRecord(execution) ? execution : undefined;
      const typeMatches =
        assignment.repositoryAccessCeiling === "write"
          ? write?.result?.passed
          : !!decision;
      const status =
        execution?.failure || write?.result?.passed === false
          ? "failed"
          : typeMatches
            ? write
              ? "write-completed"
              : "read-completed"
            : task
              ? "task-prepared"
              : "pending";
      const reportedStatus = input.executionStatuses?.find(
        (item) => item.assignmentId === assignmentId
      )?.status;
      addEvidence({
        ...source,
        kind: "execution",
        content: {
          status,
          failure: execution?.failure?.stage,
          ...(status === "pending" && reportedStatus && { reportedStatus }),
        },
      });
      if (status !== "write-completed" && status !== "read-completed")
        context.limitations.push(`Assignment ${assignmentId} is ${status}.`);
      if (
        decision &&
        shareRead &&
        decision.evidence.every(({ path }) => sharedPaths.has(path))
      )
        addEvidence({ ...source, kind: "analysis", content: decision });
      else if (decision)
        context.limitations.push(
          `Analysis for ${assignmentId} falls outside the review sharing scope.`
        );
      if (task && shareRead) {
        context.requirements.push(
          ...task.acceptanceCriteria.map((text, criterion) => ({
            ...scope,
            id: `assignment:${index}:criterion:${criterion}`,
            text,
          }))
        );
        addEvidence({
          ...scope,
          kind: "task-contract",
          invocationId: read?.id,
          digest: read?.result?.digest,
          content: {
            objective: task.objective,
            acceptanceCriteria: task.acceptanceCriteria,
          },
        });
      } else if (task) {
        context.limitations.push(
          `Task criteria for ${assignmentId} fall outside the review sharing scope.`
        );
      }
      if (write?.result?.passed) {
        try {
          const { patch, report } = readWriteArtifact(write);
          if (
            canShare(write.execution.writePaths) &&
            patch.length <= maxPatchBytes
          )
            addEvidence({
              ...scope,
              kind: "change",
              invocationId: write.id,
              digest: write.result.artifacts!.patchDigest,
              content: {
                patch: patch.toString("utf8"),
                verificationPassed:
                  report.evidence?.verification?.passed === true,
              },
            });
          else
            context.limitations.push(
              `Assignment changes for ${assignmentId} exceed the review sharing scope or patch limit.`
            );
        } catch (cause) {
          throw new ResultReviewArtifactError(
            "Assignment artifact verification failed.",
            { cause }
          );
        }
      }
    }

    const finalStatus = finalResult?.status;
    if (finalResult && finalResult.planId !== planId)
      throw new Error("Final Result Plan differs.");
    if (
      finalResult &&
      (finalStatus === "read-integrated" || finalStatus === "write-integrated")
    ) {
      const references = new Map(
        finalResult.workItemResults.map((ref) => [ref.workItemId, ref])
      );
      const hasWrites = successfulIntegrations.some(
        ({ result }) => result.status === "write-integrated"
      );
      if (
        !same(finalResult.snapshot, plan.snapshot) ||
        references.size !== plan.selectedWorkItemIds.length ||
        references.size !== finalResult.workItemResults.length ||
        successfulIntegrations.length !== references.size ||
        hasWrites !== (finalStatus === "write-integrated") ||
        successfulIntegrations.some(({ result, digest }) => {
          const ref = references.get(result.workItemId);
          return ref?.status !== result.status || ref.digest !== digest;
        })
      )
        throw new Error(
          "Final Result does not match recorded Work Item sources."
        );
      if (finalStatus === "write-integrated") {
        const approvedPaths = new Set(
          successfulIntegrations.flatMap(({ result }) =>
            result.status === "write-integrated" ? result.changedPaths : []
          )
        );
        try {
          readBoundExecutionPatch(
            finalResult.artifacts,
            plan.snapshot.commitSha,
            (report) => {
              if (
                finalResult.changedPaths.length === 0 ||
                !finalResult.changedPaths.every((path) =>
                  approvedPaths.has(path)
                ) ||
                report.planId !== planId ||
                report.status !== finalStatus ||
                !same(report.snapshot, plan.snapshot) ||
                !same(report.workItemResults, finalResult.workItemResults) ||
                !same(report.changedPaths, finalResult.changedPaths) ||
                (report.verification as { passed?: boolean } | undefined)
                  ?.passed !== true
              )
                return undefined;
              return plan.snapshot.commitSha;
            }
          );
        } catch (cause) {
          throw new ResultReviewArtifactError(
            "Final artifact verification failed.",
            { cause }
          );
        }
      }
      // FinalResult has no signed Ledger record. Use its corroborated provenance
      // as integration metadata; supply code bytes only from signed source records.
      addEvidence({
        kind: "integration",
        content: {
          status: finalStatus,
          ...(finalStatus === "write-integrated" && {
            patchDigest: finalResult.artifacts.patchDigest,
          }),
        },
        digest:
          finalStatus === "write-integrated"
            ? finalResult.artifacts.resultDigest
            : undefined,
      });
    } else {
      const status =
        finalStatus === "failed"
          ? "failed"
          : finalStatus === "pending"
            ? "pending"
            : "unavailable";
      addEvidence({ kind: "integration", content: { status } });
      if (
        status !== "unavailable" ||
        plan.assignments.some(
          ({ repositoryAccessCeiling }) => repositoryAccessCeiling === "write"
        )
      )
        context.limitations.push(`Final integration is ${status}.`);
    }

    return {
      context,
      inputDigest: governanceDigest({
        plan,
        approval: handoff.decision.id,
        context,
      }),
    };
  });
}
