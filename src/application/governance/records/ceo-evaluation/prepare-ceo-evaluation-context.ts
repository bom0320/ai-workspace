import type { GovernanceLedger } from "../ledger/ledger.js";
import { buildCeoLifecycleSources } from "./build-ceo-lifecycle-sources.js";
import { assignmentExecutionBudget } from "../assignment-plans/prepare-assignment-context.js";
import type {
  CeoEvaluationContext,
  CeoEvaluationInput,
} from "@/application/management/evaluation/ceo-evaluation/index.js";
import { fingerprintExecutionArtifacts } from "@/services/artifacts/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import { isContextPathAllowed } from "@/services/repository-inspection/index.js";
import { currentPolicyForExecutionGrant } from "../../approval/execution-delegation/flow/validate-execution-delegation-records.js";
import { isAssignmentReadRecord } from "../../authorization/phase-b/model/assignment-execution.js";
import { executionScopes } from "../../policy/execution/execution-system-policy.js";
import { resolveRecordedAssignmentPlan } from "../assignment-plans/assignment-plan-records.js";
import {
  readFinalResultArtifact,
  resolveRecordedFinalResult,
} from "../final-results/final-result-records.js";
import { withGovernanceLedger } from "../ledger/governance-transaction.js";

export class CeoEvaluationContextError extends Error {
  constructor(readonly failure: "sharing-authority" | "artifact" | "source") {
    super(failure);
  }
}

export function prepareCeoEvaluationContext(
  input: CeoEvaluationInput
): CeoEvaluationContext {
  return resolveLifecycle(input).context;
}

export function prepareExecutiveReportContext(
  input: CeoEvaluationInput,
  recover: boolean,
  ledger?: GovernanceLedger
) {
  try {
    return {
      ...resolveLifecycle(input, true, false, ledger),
      reviewIssue: undefined,
    };
  } catch (error) {
    if (!recover) throw error;
    const issue =
      error instanceof CeoEvaluationContextError ? error.failure : "source";
    const reduced = resolveLifecycle(input, true, true, ledger);
    return { ...reduced, reviewIssue: issue };
  }
}

function resolveLifecycle(
  input: CeoEvaluationInput,
  reporting = false,
  omitReview = false,
  currentLedger?: GovernanceLedger
) {
  const resolve = (ledger: GovernanceLedger) => {
    const { handoff, planId } = input;
    const resultReview: CeoEvaluationInput["resultReview"] = omitReview
      ? {
          status: "undetermined",
          summary: "Result Review evidence is unavailable.",
          findings: [],
          sources: [],
          uncertainties: [],
        }
      : input.resultReview;
    if (input.resultReview.planId !== planId)
      throw new Error("Result Review Plan differs.");
    const recorded = resolveRecordedAssignmentPlan(ledger, handoff, planId);
    const {
      plan,
      entry,
      delegation,
      decomposition,
      context,
      synthesisProposal,
    } = recorded;
    const paths = [...new Set(input.sharePaths ?? [])].sort();
    const policy = currentPolicyForExecutionGrant(
      entry,
      delegation.grant,
      Date.now()
    )?.policy;
    if (
      delegation.status !== "active" ||
      Date.parse(delegation.grant.expiresAt) <= Date.now() ||
      !policy ||
      input.resultReview.shareScopeDigest !== governanceDigest(paths)
    )
      throw new CeoEvaluationContextError("sharing-authority");
    const grantScopes = executionScopes(delegation.grant);
    const policyScopes = executionScopes(policy);
    const canSharePath = (path: string) =>
      paths.includes(path) &&
      [grantScopes.readScopes, policyScopes.readScopes].every((allowedScopes) =>
        isContextPathAllowed(path, { allowedScopes })
      );
    const checkShare = (paths: readonly string[]) => {
      if (!paths.every(canSharePath))
        throw new CeoEvaluationContextError("sharing-authority");
    };
    const workItems = plan.selectedWorkItemIds.map((id) => {
      const { objective, deliverable, dependsOn } =
        decomposition.workItems.find((item) => item.id === id)!;
      return { id, objective, deliverable, dependsOn };
    });
    const records = (entry.assignmentExecutions ?? []).filter(
      (record) =>
        record.request.planId === planId &&
        record.delegationId === delegation.id
    );
    const assignments: CeoEvaluationContext["assignments"] =
      plan.assignments.map(
        ({
          id,
          workItemId,
          specialistId,
          objective,
          deliverable,
          dependsOn,
          repositoryAccessCeiling,
        }) => {
          const read = records.find(
            (record) =>
              isAssignmentReadRecord(record) &&
              record.request.assignmentId === id
          );
          const write = records.find(
            (record) =>
              !isAssignmentReadRecord(record) &&
              record.request.assignmentId === id
          );
          const terminal = write ?? read;
          const prepared =
            read?.result &&
            "task" in read.result &&
            !!read.result.task.implementationPlan;
          let status: CeoEvaluationContext["assignments"][number]["status"] =
            "pending";
          if (
            terminal?.failure ||
            (write?.result && "passed" in write.result && !write.result.passed)
          )
            status = "failed";
          else if (
            write?.result ||
            (repositoryAccessCeiling === "read" && read?.result)
          )
            status = "completed";
          else if (!write && prepared) status = "prepared";
          else if (!write && read?.result) status = "failed";
          else if (terminal) status = "in-progress";
          return {
            id,
            workItemId,
            specialistId,
            objective,
            deliverable,
            dependsOn,
            status,
          };
        }
      );
    const integrations = (entry.workItemIntegrations ?? []).filter(
      ({ result, delegationId }) =>
        result.planId === planId && delegationId === delegation.id
    );
    const final = resolveRecordedFinalResult(ledger, handoff, planId);
    const verifyArtifact = (artifact: {
      directory: string;
      resultDigest: string;
      patchDigest?: string;
    }) => {
      try {
        if (
          governanceDigest(
            fingerprintExecutionArtifacts(
              artifact.directory,
              undefined,
              !!artifact.patchDigest
            )
          ) !== governanceDigest(artifact)
        )
          throw new Error("Artifact fingerprint differs.");
      } catch {
        throw new CeoEvaluationContextError("artifact");
      }
    };
    let finalArtifactIssue = false;
    let finalVerification: ReturnType<
      typeof readFinalResultArtifact
    >["verification"];
    if (final?.result.status === "write-integrated") {
      try {
        if (reporting)
          finalVerification = readFinalResultArtifact(
            final.result
          ).verification;
        else verifyArtifact(final.result.artifacts);
      } catch {
        if (!omitReview) throw new CeoEvaluationContextError("artifact");
        finalArtifactIssue = true;
      }
    }
    if (
      reporting &&
      !omitReview &&
      (!resultReview.inputDigest ||
        ["source", "artifact", "sharing-authority"].includes(
          resultReview.failure ?? ""
        ))
    )
      throw new CeoEvaluationContextError(
        resultReview.failure === "artifact"
          ? "artifact"
          : resultReview.failure === "sharing-authority"
            ? "sharing-authority"
            : "source"
      );
    const matchesScope = ({
      workItemId,
      assignmentId,
    }: {
      workItemId?: string;
      assignmentId?: string;
    }) =>
      (!workItemId || workItems.some(({ id }) => id === workItemId)) &&
      (!assignmentId ||
        assignments.some(
          ({ id, workItemId: owner }) =>
            id === assignmentId && owner === workItemId
        ));
    const requirements = new Map<
      string,
      { workItemId?: string; assignmentId?: string }
    >([
      ["goal", {}],
      ["direction", {}],
      ...(context.goal.constraints ?? []).map(
        (_, index) => [`constraint:${index}`, {}] as const
      ),
    ]);
    workItems.forEach(({ id }, index) => {
      for (const name of ["objective", "deliverable"])
        requirements.set(`work:${index}:${name}`, { workItemId: id });
    });
    assignments.forEach(({ id, workItemId }, index) => {
      const scope = { workItemId, assignmentId: id };
      for (const name of ["objective", "deliverable"])
        requirements.set(`assignment:${index}:${name}`, scope);
      const read = records
        .filter(isAssignmentReadRecord)
        .find(({ request }) => request.assignmentId === id);
      if (read?.result && "task" in read.result)
        read.result.task.acceptanceCriteria.forEach((_, criterion) =>
          requirements.set(`assignment:${index}:criterion:${criterion}`, scope)
        );
    });

    const sources = new Map(
      resultReview.sources.map((source) => [source.id, source])
    );
    if (sources.size !== resultReview.sources.length)
      throw new Error("Duplicate review source.");
    for (const source of sources.values()) {
      const { workItemId, assignmentId, invocationId, digest, level, kind } =
        source;
      if (
        !matchesScope(source) ||
        (level && (workItemId || assignmentId || invocationId))
      )
        throw new Error("Invalid review source scope.");
      if (assignmentId) {
        const recorded = records.filter(
          ({ request }) => request.assignmentId === assignmentId
        );
        const terminal =
          recorded.find((item) => !isAssignmentReadRecord(item)) ?? recorded[0];
        const record = recorded.find(({ id }) => id === invocationId);
        if (!record) {
          if (kind === "execution" && !terminal && !digest && !invocationId)
            continue;
          throw new Error("Review invocation is not part of this Plan.");
        }
        if (
          kind === "execution" &&
          record === terminal &&
          digest === (record.failure?.digest ?? record.result?.digest)
        )
          continue;
        if (
          isAssignmentReadRecord(record) &&
          record.result?.digest === digest &&
          record.result &&
          ((kind === "analysis" && "decision" in record.result) ||
            (kind === "task-contract" && "task" in record.result))
        ) {
          if (record.request.readScopes.some(({ kind }) => kind !== "file"))
            throw new CeoEvaluationContextError("sharing-authority");
          checkShare(record.request.readScopes.map(({ path }) => path));
          if ("decision" in record.result)
            checkShare(record.result.decision.evidence.map(({ path }) => path));
          continue;
        }
        if (
          !isAssignmentReadRecord(record) &&
          kind === "change" &&
          record.result?.passed &&
          record.result.artifacts?.patchDigest === digest &&
          digest
        ) {
          checkShare(record.execution.writePaths);
          verifyArtifact(record.result.artifacts!);
          continue;
        }
        throw new Error(
          "Review source does not match the recorded Assignment result."
        );
      }
      const item = integrations.find(
        ({ result }) => result.workItemId === workItemId
      );
      const integrated = level === "final" ? final : item;
      if (
        !invocationId &&
        kind === "integration" &&
        digest === integrated?.digest &&
        (workItemId || level)
      )
        continue;
      if (
        !invocationId &&
        kind === "change" &&
        integrated?.result.status === "write-integrated" &&
        integrated.result.artifacts.patchDigest === digest
      ) {
        checkShare(integrated.result.changedPaths);
        verifyArtifact(integrated.result.artifacts);
        continue;
      }
      throw new Error("Review integration source does not match this Plan.");
    }
    const findings = new Set<string>();
    for (const finding of resultReview.findings) {
      const scope = requirements.get(finding.requirementId);
      if (
        !scope ||
        findings.has(finding.requirementId) ||
        scope.workItemId !== finding.workItemId ||
        scope.assignmentId !== finding.assignmentId ||
        finding.evidence.some(({ sourceId }) => {
          const source = sources.get(sourceId);
          return (
            !source ||
            (scope.workItemId && scope.workItemId !== source.workItemId) ||
            (scope.assignmentId && scope.assignmentId !== source.assignmentId)
          );
        })
      )
        throw new Error("Review finding does not match this Plan.");
      findings.add(finding.requirementId);
    }
    for (const observation of resultReview.observations ?? []) {
      const referenced =
        observation.sourceId && sources.get(observation.sourceId);
      if (
        !matchesScope(observation) ||
        (observation.sourceId &&
          (!referenced ||
            referenced.workItemId !== observation.workItemId ||
            referenced.assignmentId !== observation.assignmentId ||
            referenced.level !== observation.level)) ||
        observation.missingWorkItemIds?.some(
          (id) => !workItems.some((item) => item.id === id)
        )
      )
        throw new Error("Review observation does not match this Plan.");
      if (observation.conflict) {
        const { source, paths, earlierChanges } = observation.conflict;
        for (const ref of [
          source,
          ...earlierChanges.flatMap(({ sources }) => sources),
        ])
          if (
            !matchesScope(ref) ||
            (ref.assignmentId
              ? !records.some(
                  ({ request, result }) =>
                    request.assignmentId === ref.assignmentId &&
                    result?.digest === ref.digest
                )
              : !integrations.some(
                  ({ result, digest }) =>
                    result.workItemId === ref.workItemId &&
                    digest === ref.digest
                ))
          )
            throw new Error("Review conflict source does not match this Plan.");
        checkShare([...paths, ...earlierChanges.map(({ path }) => path)]);
      }
    }
    const budget = assignmentExecutionBudget({ entry, delegation, policy });
    const lifecycle = buildCeoLifecycleSources(recorded, canSharePath, {
      records,
      integrations,
      finalStatus: finalArtifactIssue ? undefined : final?.result.status,
      reviewStatus: resultReview.status,
      reviewDigest: governanceDigest(resultReview),
      ...budget,
    });
    const coveredFinal =
      !!final &&
      sources.size > 0 &&
      [...sources.values()].some(
        (source) =>
          source.kind === "integration" &&
          source.level === "final" &&
          source.digest === final.digest
      );
    const evaluationContext: CeoEvaluationContext = {
      goal: {
        objective: context.goal.objective,
        constraints: context.goal.constraints,
      },
      approvedDirection: synthesisProposal.direction.text,
      workItems,
      assignments,
      resultReview,
      ...lifecycle,
      finalStatus: finalArtifactIssue ? undefined : final?.result.status,
      canComplete:
        coveredFinal &&
        resultReview.status === "satisfied" &&
        !resultReview.failure &&
        resultReview.uncertainties.length === 0 &&
        workItems.length === decomposition.workItems.length &&
        assignments.every(({ status }) => status === "completed") &&
        findings.size === requirements.size &&
        resultReview.findings.every(
          (finding) =>
            finding.status === "satisfied" &&
            finding.evidence.some(({ sourceId }) =>
              ["analysis", "change"].includes(sources.get(sourceId)?.kind ?? "")
            )
        ) &&
        (final?.result.status !== "write-integrated" ||
          [...sources.values()].some(
            ({ level, kind }) => level === "final" && kind === "change"
          )),
      delegation: {
        expiresAt: delegation.grant.expiresAt,
        remainingExecutions: budget.remainingExecutions,
        maxTimeoutMs: Math.min(
          policy.budget.maxTimeoutMs,
          delegation.grant.budget.maxTimeoutMs
        ),
        readScopeCount: grantScopes.readScopes.length,
        writeScopeCount: grantScopes.writeScopes.length,
      },
    };
    const finalSummary =
      !reporting || !final || finalArtifactIssue
        ? undefined
        : {
            status: final.result.status,
            recordDigest: final.digest,
            snapshotCommitSha: final.result.snapshot.commitSha,
            workItemResults: final.result.workItemResults,
            ...(final.result.status === "write-integrated" && {
              changedPaths: final.result.changedPaths.filter(canSharePath),
              changedPathsWithheld: final.result.changedPaths.some(
                (path) => !canSharePath(path)
              ),
              artifact: {
                resultDigest: final.result.artifacts.resultDigest,
                patchDigest: final.result.artifacts.patchDigest,
              },
              verification: finalVerification,
            }),
          };
    return {
      context: evaluationContext,
      finalSummary,
      finalArtifactIssue,
    };
  };
  return currentLedger ? resolve(currentLedger) : withGovernanceLedger(resolve);
}
