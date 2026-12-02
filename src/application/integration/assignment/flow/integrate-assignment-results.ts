import { orderByDependencies } from "../../shared/dependency-order.js";
import { rmSync } from "node:fs";
import {
  getAssignmentExecutionResults,
  getPreparedAssignmentPlan,
  getIntegratedAssignmentSources,
  getWorkItemExecutionBase,
} from "@/application/governance/index.js";
import { recordWorkItemIntegration } from "@/application/governance/records/work-item-integrations/work-item-integration-records.js";
import {
  integratePatches,
  IntegrationError,
  readBoundPatch,
  type IntegrationPatch,
} from "../../shared/integrate-patches.js";
import type { AssignmentIntegrationInput } from "../data-flow/input.js";
import type {
  AssignmentIntegrationOutput,
  WorkItemResult,
} from "../data-flow/output.js";

export async function integrateAssignmentResults({
  handoff,
  planId,
  workItemId,
}: AssignmentIntegrationInput): Promise<AssignmentIntegrationOutput> {
  const identity = { planId, workItemId };
  let failure: Extract<
    AssignmentIntegrationOutput,
    { status: "failed" }
  >["failure"] = "source";
  let directory: string | undefined;
  try {
    const { plan, workItems } = getPreparedAssignmentPlan(handoff, planId);
    const required = plan.assignments.filter(
      (assignment) => assignment.workItemId === workItemId
    );
    if (!plan.selectedWorkItemIds.includes(workItemId) || !required.length)
      throw new Error("Work Item is not part of the registered Plan.");
    const integrated = getIntegratedAssignmentSources(
      handoff,
      planId,
      workItemId
    );
    if (integrated) return integrated.result;
    const results = getAssignmentExecutionResults(handoff, planId, {
      includeIntegrationScope: true,
    });
    const { snapshot } = plan;
    const assignmentResults: WorkItemResult["assignmentResults"] = [];
    const writes: IntegrationPatch[] = [];
    for (const assignment of required) {
      const matches = results.filter(
        (result) =>
          result.assignmentId === assignment.id &&
          result.workItemId === workItemId
      );
      if (matches.length > 1) throw new Error("Ambiguous Assignment result.");
      const result = matches[0];
      if (result?.status === "failed" || result?.status === "denied")
        return {
          ...identity,
          status: "failed",
          failure:
            result.status === "failed" &&
            result.failure === "handoff" &&
            !result.failureRecorded
              ? "artifact"
              : "source",
        };
      if (!result || result.status === "task-prepared")
        return { ...identity, status: "pending" };
      const reference = {
        assignmentId: assignment.id,
        invocationId: result.invocationId,
        resultDigest: result.resultDigest,
      };
      if (
        assignment.repositoryAccessCeiling === "read" &&
        result.status === "read-completed"
      ) {
        assignmentResults.push({ ...reference, status: "read-completed" });
        continue;
      }
      if (
        assignment.repositoryAccessCeiling !== "write" ||
        result.status !== "write-completed" ||
        !result.integrationScope
      )
        throw new Error(
          "Assignment result does not match the registered access ceiling."
        );
      failure = "artifact";
      const artifacts = result.artifacts;
      const patch = readBoundPatch(
        artifacts,
        result.integrationScope.baseCommitSha ?? snapshot.commitSha,
        (report) =>
          (report.artifacts as { baseCommit?: string } | undefined)?.baseCommit
      );
      const { patchDigest, directory, resultDigest } = artifacts;
      if (!patchDigest) throw new Error("Missing patch digest.");
      writes.push({
        ...result.integrationScope,
        patch,
        source: {
          workItemId,
          assignmentId: assignment.id,
          digest: result.resultDigest,
        },
      });
      assignmentResults.push({
        ...reference,
        status: "write-completed",
        taskContractBinding: result.taskContractBinding,
        artifacts: { directory, patchDigest, resultDigest },
      });
      failure = "source";
    }
    const subject = { ...identity, snapshot, assignmentResults };
    if (!writes.length)
      return recordWorkItemIntegration(handoff, {
        ...subject,
        status: "read-integrated",
      });

    const item = workItems.find(({ id }) => id === workItemId);
    const executionBase = item?.dependsOn.length
      ? getWorkItemExecutionBase(handoff, planId, workItemId)
      : undefined;
    const ordered = orderByDependencies(
      required,
      ({ id }) => id,
      ({ dependsOn }) => dependsOn
    ).flatMap(({ id }) =>
      writes.filter(({ source }) => source.assignmentId === id)
    );
    const integrationSubject = {
      ...subject,
      ...(executionBase && { executionBase }),
    };
    const integrationSnapshot = executionBase
      ? { ...snapshot, commitSha: executionBase.commitSha }
      : snapshot;
    const output = await integratePatches(
      integrationSnapshot,
      ordered,
      integrationSubject,
      () => {
        getPreparedAssignmentPlan(handoff, planId);
      }
    );
    directory = output.artifacts.directory;
    const stored = recordWorkItemIntegration(handoff, {
      ...integrationSubject,
      status: "write-integrated",
      ...output,
    });
    if (
      stored.status === "write-integrated" &&
      stored.artifacts.directory !== directory
    )
      rmSync(directory, { recursive: true, force: true });
    return stored;
  } catch (error) {
    if (error instanceof IntegrationError) failure = error.failure;
    if (directory) {
      try {
        rmSync(directory, { recursive: true, force: true });
      } catch {
        failure = "cleanup";
      }
    }
    return {
      ...identity,
      status: "failed",
      failure,
      ...(error instanceof IntegrationError &&
        error.conflict && { conflict: error.conflict }),
    };
  }
}
