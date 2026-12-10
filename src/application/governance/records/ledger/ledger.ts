import {
  finalReviewSchema,
  finalReviewBinding,
  finalActionBinding,
} from "../../approval/final-review/model/final-review.js";
import { finalResultRecordSchema } from "../final-results/model/final-result-record.js";
import { hasValidFinalResultRecord } from "../final-results/model/final-result-provenance.js";
import { workItemIntegrationRecordSchema } from "../work-items/model/work-item-integration.js";
import { validateTaskExecutionContract } from "../../authorization/validate-task-execution-contract.js";
import { implementationPlanMatchesPaths } from "@/contracts/specialist/implementation-plan.js";
import { digestPreparedAssignmentTask } from "../../authorization/phase-b/model/assignment-execution.js";
import {
  assignmentDelegationBinding,
  assignmentExecutionRecordSchema,
  isAssignmentReadRecord,
  digestAssignmentWriteResult,
} from "../../authorization/phase-b/model/assignment-execution.js";
import { assignmentPlanSchema } from "../assignment-plans/assignment-plan.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import { selectAssignmentWorkItems } from "@/contracts/management/select-assignment-work-items.js";
import { validateAssignmentProposal } from "@/contracts/management/validate-assignment-proposal.js";
import { approvedDecisionSchema } from "../../approval/direction-review/model/approved-decision-record.js";
import {
  directionAnalysisSchema,
  directionReviewSchema,
} from "../../approval/direction-review/model/direction-review.js";
import { invocationReservationSchema } from "../../authorization/phase-a/model/reservation.js";
import { analysisRefinementSchema } from "../analysis/analysis-refinement.js";
import { hasValidAnalysisRefinements } from "../analysis/refinement-records.js";
import { z } from "zod";
import { staffingProposalSchema } from "@/application/management/allocation/analysis-assignment/index.js";
import { approvedOperatingScopeSchema } from "../../authorization/phase-a/model/authority.js";
import { recordedSystemPolicySchema } from "../../policy/repository/staffing/repository-staffing-policy.js";
import { recordedHumanDelegationPolicySchema } from "../../approval/staffing/delegation/human-delegation-policy.js";
import { approvalRecordSchema } from "../../approval/staffing/approval-record.js";
import { humanConfirmationEvidenceSchema as confirmation } from "../../approval/shared/confirmation.js";
import { executionDelegationSchema } from "../../approval/execution-delegation/model/execution-delegation.js";
import { hasValidExecutionDelegationRecords } from "../../approval/execution-delegation/flow/validate-execution-delegation-records.js";
import {
  executionScopes,
  isExecutionScopeContained,
  recordedExecutionPolicySchema,
} from "../../policy/repository/execution/repository-execution-policy.js";
import { hasValidExecutionPolicyRecords } from "../../policy/repository/execution/validate-execution-policy.js";
import {
  workItemExecutionSourceSchema,
  executionReservationSchema,
} from "../legacy-execution/work-item-execution-records.js";
import { executionDecompositionSchema } from "../work-items/model/work-decomposition.js";
import { hasValidExecutionReservations } from "../legacy-execution/validate-execution-reservations.js";
const text = z.string().min(1);

export const governanceLedgerSchema = z
  .object({
    repositories: z.record(
      text,
      z
        .object({
          systems: z.array(
            z
              .object({
                version: z.number().int().positive(),
                configuration: recordedSystemPolicySchema,
                approval: confirmation,
              })
              .strict()
          ),
          delegations: z.array(recordedHumanDelegationPolicySchema),
          // Absent in historical ledgers. Reads never add defaults or rewrite history.
          // Legacy read compatibility only; new Reviews carry their own Context.
          directionAnalyses: z.array(directionAnalysisSchema).optional(),
          directionReviews: z.array(directionReviewSchema).optional(),
          approvedDecisions: z.array(approvedDecisionSchema).optional(),
          executionPolicies: z.array(recordedExecutionPolicySchema).optional(),
          executionDelegations: z.array(executionDelegationSchema).optional(),
          executionDecompositions: z
            .array(executionDecompositionSchema)
            .optional(),
          assignmentPlans: z.array(assignmentPlanSchema).optional(),
          finalReviews: z.array(finalReviewSchema).optional(),
          finalResults: z.array(finalResultRecordSchema).optional(),
          workItemIntegrations: z
            .array(workItemIntegrationRecordSchema)
            .optional(),
          workItemExecutionSources: z
            .array(workItemExecutionSourceSchema)
            .optional(),
          assignmentExecutions: z
            .array(assignmentExecutionRecordSchema)
            .optional(),
          executionReservations: z.array(executionReservationSchema).optional(),
          reservations: z.array(invocationReservationSchema).optional(),
          analysisRefinements: z.array(analysisRefinementSchema).optional(),
          issuances: z.array(
            z
              .object({
                proposal: staffingProposalSchema,
                approval: approvalRecordSchema,
                scope: approvedOperatingScopeSchema,
              })
              .strict()
          ),
        })
        .strict()
    ),
  })
  .strict()
  .superRefine((ledger, context) => {
    const ids = new Set<string>();
    const executionIds = new Set<string>();
    const delegationIds = new Set<string>();
    const executionApprovalIds = new Set<string>();
    const staffingConfirmationIds = new Set<string>();
    const finalConfirmationIds = new Set<string>();
    const directionConfirmationCounts = new Map<string, number>();
    for (const entry of Object.values(ledger.repositories)) {
      for (const { approval } of [...entry.systems, ...entry.delegations])
        staffingConfirmationIds.add(approval.id);
      for (const { approval } of entry.issuances)
        if (approval.source.type === "direct-human")
          staffingConfirmationIds.add(approval.source.confirmation.id);
      for (const { resolution } of entry.directionReviews ?? []) {
        if (!resolution) continue;
        const id = resolution.confirmation.id;
        directionConfirmationCounts.set(
          id,
          (directionConfirmationCounts.get(id) ?? 0) + 1
        );
      }
    }
    for (const [key, entry] of Object.entries(ledger.repositories)) {
      if (!hasValidAnalysisRefinements(entry))
        context.addIssue({
          code: "custom",
          message: "Invalid Analysis Refinement or cumulative budget.",
        });
      const planIds = new Set<string>();
      for (const { id, ...plan } of entry.assignmentPlans ?? []) {
        const decomposition = entry.executionDecompositions?.find(
          ({ binding }) => binding === plan.decompositionBinding
        );
        const selected =
          decomposition &&
          selectAssignmentWorkItems(
            decomposition.workItems,
            plan.selectedWorkItemIds
          );
        if (
          planIds.has(id) ||
          governanceDigest(plan) !== id ||
          governanceDigest(plan.snapshot.repositoryRoot) !== key ||
          !selected ||
          validateAssignmentProposal(plan.assignments, selected)
        )
          context.addIssue({
            code: "custom",
            message: "Invalid Assignment Plan binding.",
          });
        planIds.add(id);
      }
      const finalReviewIds = new Set<string>();
      for (const {
        id,
        binding,
        resolution,
        ...subject
      } of entry.finalReviews ?? []) {
        const plan = entry.assignmentPlans?.find(
          ({ id }) => id === subject.planId
        );
        const decomposition = entry.executionDecompositions?.find(
          ({ binding }) => binding === plan?.decompositionBinding
        );
        const delegation = entry.executionDelegations?.find(
          ({ id }) => id === subject.delegationId
        );
        const final = entry.finalResults?.find(
          ({ digest }) => digest === subject.finalResultDigest
        );
        const action =
          resolution &&
          (
            {
              accepted: "accept",
              rejected: "reject",
              deferred: "defer",
            } as const
          )[resolution.status];
        if (
          finalReviewIds.has(id) ||
          id !== binding ||
          finalReviewBinding(subject) !== binding ||
          !plan ||
          decomposition?.approvedDecisionId !== subject.decisionId ||
          delegation?.approvedDecisionId !== subject.decisionId ||
          (subject.finalResultDigest &&
            (!final ||
              final.result.planId !== plan.id ||
              final.delegationId !== delegation.id)) ||
          (resolution &&
            action &&
            (finalConfirmationIds.has(resolution.confirmation.id) ||
              staffingConfirmationIds.has(resolution.confirmation.id) ||
              directionConfirmationCounts.has(resolution.confirmation.id) ||
              resolution.confirmation.uid !== process.getuid?.() ||
              Date.parse(resolution.confirmation.confirmedAt) >
                Date.parse(resolution.resolvedAt) ||
              resolution.confirmationBinding !==
                finalActionBinding({ reviewId: id, binding, action })))
        )
          context.addIssue({
            code: "custom",
            message: "Invalid Final Review record or confirmation binding.",
          });
        finalReviewIds.add(id);
        if (resolution) finalConfirmationIds.add(resolution.confirmation.id);
      }
      const assignmentKeys = new Set<string>();
      const workItemPlans = new Map<string, string>();
      const executionCounts = new Map<string, number>();
      for (const reservation of entry.executionReservations ?? [])
        executionCounts.set(
          reservation.delegationId,
          (executionCounts.get(reservation.delegationId) ?? 0) + 1
        );
      for (const record of entry.assignmentExecutions ?? []) {
        const plan = entry.assignmentPlans?.find(
          ({ id }) => id === record.request.planId
        );
        const decomposition = entry.executionDecompositions?.find(
          ({ binding }) => binding === plan?.decompositionBinding
        );
        const assignment = plan?.assignments.find(
          ({ id }) => id === record.request.assignmentId
        );
        const delegation = entry.executionDelegations?.find(
          ({ id }) => id === record.delegationId
        );
        const policyRecord = entry.executionPolicies?.find(
          ({ version }) => version === delegation?.grant.policyVersion
        );
        const policy = policyRecord?.policy;
        const { execution, request } = record;
        const preparedDigests =
          isAssignmentReadRecord(record) &&
          record.result &&
          "status" in record.result
            ? digestPreparedAssignmentTask(record, record.result)
            : undefined;
        const count = (executionCounts.get(record.delegationId) ?? 0) + 1;
        const key = JSON.stringify([
          request.planId,
          request.assignmentId,
          request.access,
        ]);
        const workKey = JSON.stringify([
          record.delegationId,
          assignment?.workItemId,
        ]);
        const competing = workItemPlans.get(workKey);
        const scope = isAssignmentReadRecord(record)
          ? { readScopes: record.request.readScopes, writeScopes: [] }
          : {
              readScopes: record.request.readPaths.map((path) => ({
                kind: "file" as const,
                path,
              })),
              writeScopes: record.execution.writePaths.map((path) => ({
                kind: "file" as const,
                path,
              })),
            };
        let validWrite = true;
        if (!isAssignmentReadRecord(record)) {
          const source = entry.assignmentExecutions
            ?.filter(isAssignmentReadRecord)
            .find(({ id }) => id === record.execution.preparedInvocationId);
          const task =
            source?.result && "status" in source.result
              ? source.result
              : undefined;
          validWrite = false;
          if (
            source?.claimedAt &&
            task?.task.implementationPlan &&
            policy &&
            delegation &&
            plan?.writeDetailingVersion === 1 &&
            assignment?.repositoryAccessCeiling === "write" &&
            source.delegationId === record.delegationId &&
            source.request.planId === request.planId &&
            source.request.assignmentId === request.assignmentId &&
            source.claimedAt <= record.reservedAt &&
            governanceDigest(source.execution.executionBase ?? null) ===
              governanceDigest(record.execution.executionBase ?? null) &&
            request.access === "write" &&
            task.taskContractBinding === request.taskContractBinding &&
            record.execution.taskContractBinding ===
              request.taskContractBinding &&
            governanceDigest(record.execution.readPaths) ===
              governanceDigest(request.readPaths) &&
            governanceDigest(record.execution.writePaths) ===
              governanceDigest(task.task.allowedPaths) &&
            governanceDigest(record.execution.verification) ===
              governanceDigest(task.task.verification) &&
            policy.workerMode === record.execution.workerMode &&
            delegation.grant.workerMode === record.execution.workerMode
          ) {
            try {
              validateTaskExecutionContract(task.task, policy);
              validateTaskExecutionContract(task.task, delegation.grant);
              validWrite =
                !record.result ||
                (!!record.claimedAt &&
                  record.result.digest ===
                    digestAssignmentWriteResult(record, record.result));
            } catch {
              // Invalid historical Write record.
            }
          }
        }
        if (
          executionIds.has(record.id) ||
          assignmentKeys.has(key) ||
          (competing !== undefined && competing !== request.planId) ||
          entry.executionReservations?.some(
            ({ sourceId, delegationId }) =>
              delegationId === record.delegationId &&
              entry.workItemExecutionSources?.some(
                (source) =>
                  source.id === sourceId &&
                  source.workItemId === assignment?.workItemId
              )
          ) ||
          !delegation ||
          !policy ||
          !decomposition ||
          !plan ||
          !assignment ||
          delegation.approvedDecisionId !== decomposition.approvedDecisionId ||
          execution.specialistId !== assignment.specialistId ||
          execution.id !== record.id ||
          execution.planId !== request.planId ||
          execution.assignmentId !== request.assignmentId ||
          execution.timeoutMs !== request.timeoutMs ||
          execution.delegationId !== record.delegationId ||
          execution.delegationBinding !==
            assignmentDelegationBinding(delegation) ||
          execution.policyBinding !== policyRecord.binding ||
          execution.expiresAt !== delegation.grant.expiresAt ||
          governanceDigest(execution.snapshot) !==
            governanceDigest(plan.snapshot) ||
          !validWrite ||
          (isAssignmentReadRecord(record) &&
            (governanceDigest(record.execution.initialReadPaths ?? null) !==
              governanceDigest(record.request.initialReadPaths ?? null) ||
              governanceDigest(record.execution.readScopes) !==
                governanceDigest(record.request.readScopes))) ||
          (execution.executionBase &&
            (new Set(
              execution.executionBase.sources.map(
                ({ invocationId }) => invocationId
              )
            ).size !== execution.executionBase.sources.length ||
              !execution.executionBase.sources.every(
                ({ invocationId, resultDigest }) =>
                  entry.assignmentExecutions?.some(
                    (prior) =>
                      !isAssignmentReadRecord(prior) &&
                      prior.id === invocationId &&
                      prior.id !== record.id &&
                      prior.claimedAt &&
                      prior.request.planId === request.planId &&
                      prior.delegationId === record.delegationId &&
                      prior.result?.passed &&
                      prior.result.digest === resultDigest &&
                      prior.claimedAt <= record.reservedAt
                  )
              ))) ||
          record.binding !== governanceDigest({ request, execution }) ||
          !isExecutionScopeContained(scope, executionScopes(policy)) ||
          !isExecutionScopeContained(
            scope,
            executionScopes(delegation.grant)
          ) ||
          request.timeoutMs >
            Math.min(
              policy.budget.maxTimeoutMs,
              delegation.grant.budget.maxTimeoutMs
            ) ||
          count >
            Math.min(
              policy.budget.maxExecutions,
              delegation.grant.budget.maxExecutions
            ) ||
          record.reservedAt < delegation.issuedAt ||
          Date.parse(record.reservedAt) + request.timeoutMs >
            Date.parse(execution.expiresAt) ||
          (record.claimedAt &&
            (record.claimedAt < record.reservedAt ||
              Date.parse(record.claimedAt) + request.timeoutMs >
                Date.parse(execution.expiresAt))) ||
          (record.failure &&
            (record.result ||
              record.failure.digest !==
                governanceDigest({
                  id: record.id,
                  binding: record.binding,
                  stage: record.failure.stage,
                  ...(record.failure.reason && {
                    reason: record.failure.reason,
                  }),
                }))) ||
          (isAssignmentReadRecord(record) &&
            record.result &&
            (!record.claimedAt ||
              ("status" in record.result
                ? plan.writeDetailingVersion !== 1 ||
                  assignment.repositoryAccessCeiling !== "write" ||
                  (record.result.task.implementationPlan
                    ? record.result.task.implementationSteps !== undefined ||
                      !implementationPlanMatchesPaths(
                        record.result.task.implementationPlan,
                        record.result.task.allowedPaths
                      )
                    : !record.result.task.implementationSteps?.length) ||
                  record.result.taskContractBinding !==
                    preparedDigests?.taskContractBinding ||
                  record.result.digest !== preparedDigests?.digest
                : (plan.writeDetailingVersion === 1 &&
                    assignment.repositoryAccessCeiling === "write") ||
                  record.result.decision.specialistId !==
                    assignment.specialistId ||
                  record.result.digest !==
                    governanceDigest({
                      id: record.id,
                      binding: record.binding,
                      decision: record.result.decision,
                      ...(record.result.contextDigest && {
                        contextDigest: record.result.contextDigest,
                      }),
                    }))))
        )
          context.addIssue({
            code: "custom",
            message: "Invalid Assignment execution record.",
          });
        executionIds.add(record.id);
        assignmentKeys.add(key);
        workItemPlans.set(workKey, request.planId);
        executionCounts.set(record.delegationId, count);
      }
      const finalResultKeys = new Set<string>();
      for (const record of entry.finalResults ?? []) {
        const key = JSON.stringify([record.delegationId, record.result.planId]);
        if (
          finalResultKeys.has(key) ||
          !hasValidFinalResultRecord(entry, record)
        )
          context.addIssue({
            code: "custom",
            message: "Invalid or duplicate Final Result binding.",
          });
        finalResultKeys.add(key);
      }
      const integrationKeys = new Set<string>();
      for (const { digest, ...record } of entry.workItemIntegrations ?? []) {
        const { delegationId, approvalBinding, result } = record;
        const plan = entry.assignmentPlans?.find(
          ({ id }) => id === result.planId
        );
        const delegation = entry.executionDelegations?.find(
          ({ id }) => id === delegationId
        );
        const approval = entry.approvedDecisions?.find(
          ({ id }) => id === delegation?.approvedDecisionId
        );
        const decomposition = entry.executionDecompositions?.find(
          ({ binding }) => binding === plan?.decompositionBinding
        );
        const required = plan?.assignments.filter(
          ({ workItemId }) => workItemId === result.workItemId
        );
        const integrationKey = JSON.stringify([
          delegationId,
          result.planId,
          result.workItemId,
        ]);
        if (
          integrationKeys.has(integrationKey) ||
          !approval ||
          approval.id !== decomposition?.approvedDecisionId ||
          approvalBinding !== governanceDigest(approval) ||
          !plan?.selectedWorkItemIds.includes(result.workItemId) ||
          governanceDigest(plan.snapshot) !==
            governanceDigest(result.snapshot) ||
          (result.status === "write-integrated" &&
            result.executionBase &&
            (new Set(
              result.executionBase.sources.map(
                ({ invocationId }) => invocationId
              )
            ).size !== result.executionBase.sources.length ||
              !result.executionBase.sources.every(
                ({ invocationId, resultDigest }) =>
                  entry.assignmentExecutions?.some(
                    (prior) =>
                      !isAssignmentReadRecord(prior) &&
                      prior.id === invocationId &&
                      prior.delegationId === delegationId &&
                      prior.request.planId === result.planId &&
                      prior.claimedAt &&
                      !prior.failure &&
                      prior.result?.passed &&
                      prior.result.digest === resultDigest &&
                      plan.assignments.some(
                        ({ id, workItemId }) =>
                          id === prior.request.assignmentId &&
                          workItemId !== result.workItemId
                      )
                  )
              ))) ||
          digest !== governanceDigest(record) ||
          required?.length !== result.assignmentResults.length ||
          (result.status === "write-integrated") !==
            result.assignmentResults.some(
              ({ status }) => status === "write-completed"
            ) ||
          !result.assignmentResults.every((ref, index) => {
            const assignment = required?.[index];
            const source = entry.assignmentExecutions?.find(
              ({ id }) => id === ref.invocationId
            );
            if (
              ref.assignmentId !== assignment?.id ||
              !source?.claimedAt ||
              source.failure ||
              source.delegationId !== delegationId ||
              source.request.planId !== result.planId ||
              source.request.assignmentId !== ref.assignmentId ||
              source.result?.digest !== ref.resultDigest
            )
              return false;
            if (ref.status === "read-completed")
              return (
                assignment?.repositoryAccessCeiling === "read" &&
                isAssignmentReadRecord(source) &&
                !!source.result &&
                !("status" in source.result)
              );
            return (
              assignment?.repositoryAccessCeiling === "write" &&
              !isAssignmentReadRecord(source) &&
              source.result?.passed &&
              source.request.taskContractBinding === ref.taskContractBinding &&
              governanceDigest(source.result.artifacts) ===
                governanceDigest(ref.artifacts)
            );
          })
        )
          context.addIssue({
            code: "custom",
            message: "Invalid Work Item integration binding.",
          });
        integrationKeys.add(integrationKey);
      }
      if (!hasValidExecutionReservations(entry, key, executionIds))
        context.addIssue({
          code: "custom",
          message: "Invalid execution provenance or reservation.",
        });
      if (
        !hasValidExecutionPolicyRecords(
          key,
          entry,
          executionApprovalIds,
          staffingConfirmationIds,
          directionConfirmationCounts
        ) ||
        !hasValidExecutionDelegationRecords(
          key,
          entry,
          delegationIds,
          executionApprovalIds,
          staffingConfirmationIds,
          directionConfirmationCounts
        )
      )
        context.addIssue({
          code: "custom",
          message:
            "Invalid Execution Delegation or Execution System Policy record.",
        });
      const counts = new Map<string, number>();
      for (const reservation of entry.reservations ?? []) {
        const issuance = entry.issuances.find(
          ({ scope }) =>
            scope.id === reservation.scopeId &&
            scope.version === reservation.scopeVersion
        );
        if (
          ids.has(reservation.invocationId) ||
          !issuance ||
          !issuance.scope.assignments.some(
            ({ assignmentId }) => assignmentId === reservation.assignmentId
          ) ||
          Date.parse(reservation.reservedAt) <
            Date.parse(issuance.approval.approvedAt)
        ) {
          context.addIssue({
            code: "custom",
            message: "Invalid Invocation reservation binding or duplicate ID.",
          });
          continue;
        }
        ids.add(reservation.invocationId);
        const key = `${reservation.scopeId}:${reservation.scopeVersion}`;
        const count = (counts.get(key) ?? 0) + 1;
        counts.set(key, count);
        if (count > issuance.scope.budget.maxAgentInvocations)
          context.addIssue({
            code: "custom",
            message: "Stored Invocation reservations exceed Scope budget.",
          });
      }
    }
  });
export type GovernanceLedger = z.infer<typeof governanceLedgerSchema>;
export type RepositoryGovernance = GovernanceLedger["repositories"][string];
