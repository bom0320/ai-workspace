import { governanceDigest } from "@/services/governance-records/index.js";
import type { CeoLifecycleSource } from "@/application/management/evaluation/ceo-evaluation/index.js";
import { validateStoredIssuanceRecord } from "../../approval/staffing/flow/validate-staffing-issuance.js";
import { isAssignmentReadRecord } from "../../authorization/phase-b/model/assignment-execution.js";
import { approvedAnalysisLimits } from "../analysis/analysis-budget.js";
import type { resolveRecordedAssignmentPlan } from "../assignment-plans/assignment-plan-records.js";

type RecordedPlan = ReturnType<typeof resolveRecordedAssignmentPlan>;

export function buildCeoLifecycleSources(
  recorded: RecordedPlan,
  canSharePath: (path: string) => boolean,
  phaseB: {
    records: NonNullable<RecordedPlan["entry"]["assignmentExecutions"]>;
    integrations: NonNullable<RecordedPlan["entry"]["workItemIntegrations"]>;
    finalStatus?: string;
    reviewStatus: string;
    reviewDigest: string;
    remainingExecutions: number;
    maxExecutions: number;
  }
) {
  const {
    entry,
    review,
    context,
    synthesisProposal,
    decision,
    delegation,
    decomposition,
    plan,
    analysisSources,
  } = recorded;
  const issuance = entry.issuances.find(
    ({ scope }) => scope.id === review.scopeId
  );
  if (!issuance) throw new Error("Missing analysis origin.");
  const rootId = issuance.proposal.refinement?.rootScopeId ?? issuance.scope.id;
  const scopes = entry.issuances.filter(
    ({ scope, proposal }) =>
      scope.id === rootId || proposal.refinement?.rootScopeId === rootId
  );
  for (const scope of scopes) validateStoredIssuanceRecord(scope, entry);
  const root = scopes.find(({ scope }) => scope.id === rootId);
  if (!root) throw new Error("Missing initial staffing issuance.");
  const scopeIds = new Set(scopes.map(({ scope }) => scope.id));
  const analysisReservations = (entry.reservations ?? []).filter(
    ({ scopeId }) => scopeIds.has(scopeId)
  );
  const refinements = (entry.analysisRefinements ?? []).filter(
    (round) => round.rootScopeId === rootId
  );
  const specialistIds = [
    ...new Set(
      scopes.flatMap(({ scope }) =>
        scope.assignments.map(({ specialistId }) => specialistId)
      )
    ),
  ];
  const approvedStaffing = scopes.map(({ scope, approval }) => ({
    source: approval.source.type,
    specialists: scope.assignments.map(({ specialistId, assignmentId }) => ({
      specialistId,
      assignmentId,
    })),
  }));
  const analysis = context.decisions.map((result) => {
    const selected = context.assignments.find(
      ({ specialistId }) => specialistId === result.specialistId
    );
    const source = analysisSources.find(
      ({ assignment }) => assignment.assignmentId === selected?.assignmentId
    );
    const evidence =
      source &&
      result.evidence.filter(
        ({ path }) =>
          source.assignment.contextPaths.includes(path) && canSharePath(path)
      );
    return {
      specialistId: result.specialistId,
      assignmentId: source?.assignment.assignmentId,
      evidenceCount: result.evidence.length,
      sharedEvidence: (evidence ?? []).map(({ path, lineStart, lineEnd }) => ({
        path,
        lineStart,
        lineEnd,
      })),
      risksRecorded: result.risks.length,
      uncertaintiesRecorded: result.uncertainty.length,
    };
  });
  const comparison =
    context.comparison.status === "completed"
      ? {
          status: "completed",
          findings: context.comparison.comparison.findings.map(
            ({ relation, positions }) => ({
              relation,
              specialistIds: positions.map(({ specialistId }) => specialistId),
            })
          ),
          gaps: context.comparison.comparison.gaps.map(
            ({ kind, specialistIds }) => ({ kind, specialistIds })
          ),
        }
      : { status: "skipped", reason: context.comparison.reason };
  const readRecords = phaseB.records.filter(isAssignmentReadRecord);
  const failures = phaseB.records.filter(
    (record) =>
      !!record.failure ||
      (!isAssignmentReadRecord(record) && record.result?.passed === false)
  );
  const sources: CeoLifecycleSource[] = [
    {
      id: "goal",
      category: "goal",
      availability: "available",
      data: { field: "goal" },
    },
    {
      id: "staffing",
      category: "staffing",
      availability: "available",
      data: {
        specialistIds,
        issuances: approvedStaffing,
        refinements: refinements.map(({ requests }) => ({
          assignments: requests.map(({ assignmentId }) => assignmentId),
        })),
      },
    },
    {
      id: "analysis",
      category: "analysis",
      availability: "limited",
      data: { decisions: analysis },
    },
    {
      id: "comparison",
      category: "comparison",
      availability: "limited",
      data: comparison,
    },
    {
      id: "synthesis",
      category: "synthesis",
      availability: "limited",
      data: {
        revisionCount: review.revision,
        directionSources: synthesisProposal.direction.sources,
        rationaleSources: synthesisProposal.rationale.map(
          ({ sources }) => sources
        ),
        tradeoffSources: synthesisProposal.tradeoffs.map(
          ({ sources }) => sources
        ),
        riskSources: synthesisProposal.risks.map(({ sources }) => sources),
        unresolvedIssueCount: synthesisProposal.unresolvedIssues.length,
      },
    },
    {
      id: "approval",
      category: "approval",
      availability: "available",
      data: {
        decisionId: decision.id,
        delegationId: delegation.id,
        jointApproval:
          review.resolution?.action.action === "approve" &&
          !!review.resolution.action.executionDelegation,
        approvedExecutionBudget: delegation.grant.budget.maxExecutions,
      },
    },
    {
      id: "decomposition",
      category: "decomposition",
      availability: "available",
      data: {
        registeredWorkCount: decomposition.workItems.length,
        selectedWorkCount: plan.selectedWorkItemIds.length,
        workItemSources: decomposition.workItems
          .filter(({ id }) => plan.selectedWorkItemIds.includes(id))
          .map(({ id, sources }) => ({ id, sources })),
      },
    },
    {
      id: "plan",
      category: "plan",
      availability: "available",
      data: {
        assignments: plan.assignments.map(
          ({ id, repositoryAccessCeiling, contextRequest, rationale }) => ({
            id,
            repositoryAccessCeiling,
            contextRequestRecorded: !!contextRequest,
            rationaleSources: rationale?.sources,
            dependencyRationaleRecorded: !!rationale?.dependencies.length,
          })
        ),
      },
    },
    {
      id: "execution",
      category: "execution",
      availability: phaseB.records.length ? "available" : "unavailable",
      data: {
        failures: failures.map(({ request, failure }) => ({
          assignmentId: request.assignmentId,
          access: request.access,
          cause: failure?.stage ?? "write-verification-failed",
        })),
      },
    },
    {
      id: "integration",
      category: "integration",
      availability:
        phaseB.integrations.length || phaseB.finalStatus
          ? "available"
          : "unavailable",
      data: {
        workItems: phaseB.integrations.map(({ result }) => ({
          id: result.workItemId,
          status: result.status,
        })),
        finalStatus: phaseB.finalStatus,
      },
    },
    {
      id: "review",
      category: "review",
      availability: "available",
      data: { status: phaseB.reviewStatus, reviewDigest: phaseB.reviewDigest },
    },
    {
      id: "metrics",
      category: "metrics",
      availability: "available",
      data: {
        analysis: {
          ...recordedClaimDelay(analysisReservations),
          reserved: analysisReservations.length,
          claimed: analysisReservations.filter(({ claimedAt }) => !!claimedAt)
            .length,
          recordedDecisions: analysisReservations.filter(
            ({ decisionDigest }) => !!decisionDigest
          ).length,
          recordedRefinements: refinements.length,
          ...approvedAnalysisLimits(root.scope),
        },
        execution: {
          ...recordedClaimDelay(phaseB.records),
          reserved: phaseB.records.length,
          claimed: phaseB.records.filter(({ claimedAt }) => !!claimedAt).length,
          completedReads: readRecords.filter(
            ({ result }) => result && "decision" in result
          ).length,
          preparedWrites: readRecords.filter(
            ({ result }) => result && "task" in result
          ).length,
          verifiedWrites: phaseB.records.filter(
            (record) => !isAssignmentReadRecord(record) && record.result?.passed
          ).length,
          recordedFailures: failures.length,
          delegationBudgetLimit: phaseB.maxExecutions,
          delegationBudgetConsumed:
            phaseB.maxExecutions - phaseB.remainingExecutions,
          remainingExecutions: phaseB.remainingExecutions,
        },
      },
    },
    {
      id: "governance",
      category: "governance",
      availability: "available",
      data: {
        approvalAndPlanProvenanceVerified: true,
        currentSharingAuthorityVerified: true,
        ...(phaseB.finalStatus === "write-integrated" && {
          finalArtifactVerified: true,
        }),
      },
    },
  ];
  return {
    sources: sources.map((source) => ({
      ...source,
      id: governanceDigest({
        planId: plan.id,
        reviewDigest: phaseB.reviewDigest,
        source: source.id,
      }),
    })),
    limitations: [
      "Phase A analysis and comparison are projected as structural evidence. Raw decisions, comparison commentary, synthesis rationale text and file contents are withheld. Evidence locations require explicit sharing and an approved original assignment path.",
      "Staffing Draft revisions, unregistered proposals and intermediate Assessment and Comparison reasoning are not durably available. Refinement records describe registered requests and do not restore Assessment text.",
      "Recorded reservations, claims, decisions and successful execution results are distinct. End-to-end runtime, total model calls, costs and token counts are not measured by these records.",
      "The Result Review is a verified input of this workflow, not a separately signed approval record. Deployment and realized operational benefit were not verified.",
      ...(!phaseB.records.length
        ? ["No Assignment execution records are available for this Plan."]
        : []),
      ...(!phaseB.finalStatus
        ? ["No verified FinalResult is available for this Plan."]
        : []),
    ],
  };
}

function recordedClaimDelay(
  records: { reservedAt: string; claimedAt?: string }[]
) {
  const samples = records.flatMap(({ reservedAt, claimedAt }) =>
    claimedAt ? [Date.parse(claimedAt) - Date.parse(reservedAt)] : []
  );
  return samples.length
    ? {
        reservationToClaim: {
          samples: samples.length,
          totalMs: samples.reduce((sum, elapsed) => sum + elapsed, 0),
        },
      }
    : {};
}
