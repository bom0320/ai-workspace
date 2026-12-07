import { hasValidFinalResultRecord } from "./model/final-result-provenance.js";
import { getPatchPaths } from "@/infrastructure/git/index.js";
import { readBoundExecutionPatch } from "@/services/artifacts/index.js";
import { governanceDigest } from "@/services/governance-records/index.js";
import {
  resolvePreparedAssignmentPlan,
  resolveRecordedAssignmentPlan,
} from "../assignment-plans/assignment-plan-records.js";
import type { Handoff } from "../assignment-plans/prepare-assignment-context.js";
import type { GovernanceLedger } from "../ledger/ledger.js";
import { withGovernanceLedger } from "../ledger/governance-transaction.js";
import {
  finalResultSchema,
  type FinalResult,
} from "./model/final-result-record.js";

const same = (a: unknown, b: unknown) =>
  governanceDigest(a ?? null) === governanceDigest(b ?? null);

export function readFinalResultArtifact(
  result: Extract<FinalResult, { status: "write-integrated" }>
) {
  let verification: { passed: true; commands: string[] } | undefined;
  const patch = readBoundExecutionPatch(
    result.artifacts,
    result.snapshot.commitSha,
    (report) => {
      const checks = report.verification as
        | {
            passed?: boolean;
            commands?: { command: string; passed: boolean }[];
          }
        | undefined;
      if (
        report.planId !== result.planId ||
        report.status !== result.status ||
        !same(report.snapshot, result.snapshot) ||
        !same(report.workItemResults, result.workItemResults) ||
        !same(report.changedPaths, result.changedPaths) ||
        !same(report.pathOverlaps, result.pathOverlaps) ||
        checks?.passed !== true ||
        !Array.isArray(checks.commands) ||
        checks.commands.some(
          ({ command, passed }) =>
            typeof command !== "string" || passed !== true
        )
      )
        return undefined;
      verification = {
        passed: true,
        commands: checks.commands.map(({ command }) => command),
      };
      return result.snapshot.commitSha;
    }
  );
  const paths = getPatchPaths(patch);
  if (!same(paths, [...result.changedPaths].sort()))
    throw new Error("Final patch paths do not match the recorded change set.");
  return { patch, paths, verification };
}

export function resolveRecordedFinalResult(
  ledger: GovernanceLedger,
  handoff: Handoff,
  planId: string
) {
  const { entry, delegation, approvalBinding } = resolveRecordedAssignmentPlan(
    ledger,
    handoff,
    planId
  );
  return entry.finalResults?.find(
    (record) =>
      record.result.planId === planId &&
      record.delegationId === delegation.id &&
      record.approvalBinding === approvalBinding
  );
}

// The only production caller is Integration, after verification and cleanup.
// Artifact hashes alone do not authorize a write to the Ledger.
export function recordFinalResult(
  handoff: Handoff,
  generated: FinalResult
): FinalResult {
  const result = finalResultSchema.parse(generated);
  return withGovernanceLedger((ledger, save) => {
    const { entry, delegation, decision } = resolvePreparedAssignmentPlan(
      ledger,
      handoff,
      result.planId
    );
    const subject = {
      delegationId: delegation.id,
      approvalBinding: governanceDigest(decision),
      result,
    };
    const record = { ...subject, digest: governanceDigest(subject) };
    if (!hasValidFinalResultRecord(entry, record))
      throw new Error("Final integration provenance differs.");
    if (result.status === "write-integrated") readFinalResultArtifact(result);
    const prior = entry.finalResults?.find(
      ({ result: priorResult, delegationId }) =>
        priorResult.planId === result.planId && delegationId === delegation.id
    );
    if (prior) {
      const withoutDirectory = (value: FinalResult) =>
        value.status === "read-integrated"
          ? value
          : {
              ...value,
              artifacts: { ...value.artifacts, directory: undefined },
            };
      if (!same(withoutDirectory(prior.result), withoutDirectory(result)))
        throw new Error(
          "Final integration has already been recorded with different content."
        );
      if (prior.result.status === "write-integrated")
        readFinalResultArtifact(prior.result);
      return prior.result;
    }
    (entry.finalResults ??= []).push(record);
    save();
    return result;
  });
}
